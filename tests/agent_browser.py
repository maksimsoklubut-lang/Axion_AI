"""Playwright with fixture LLM and HTTP auth/storage; RLS is tested separately in PostgreSQL."""

import argparse, asyncio, json, shutil, threading, hashlib
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from http.server import ThreadingHTTPServer
from browser import Handler, BackendFixture
from playwright.async_api import async_playwright, expect


class AgentFixture(BackendFixture):
    def __init__(self):
        super().__init__()
        self.tasks = {}
        self.step = 0
        self.guests = 0
        self.memory = ""
        self.lost_write_ack = False
        self.cloud_steps = []
        self.routes = []

    async def route(self, route):
        req = route.request
        u = urlparse(req.url)
        p = u.path
        q = parse_qs(u.query)

        async def reply(data, status=200, typ="application/json"):
            return await route.fulfill(
                status=status,
                content_type=typ,
                headers={
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Headers": "*",
                    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
                },
                body=json.dumps(data, ensure_ascii=False) if typ == "application/json" else data,
            )

        if req.method == "OPTIONS":
            return await reply("", 204, "text/plain")
        if p.endswith("/config.js"):
            return await reply(
                "window.AXION_CONFIG={supabaseUrl:'https://fixture.supabase.co',publishableKey:'sb_publishable_test',allowedTunnelHosts:['compute.axion.test','second.axion.test'],allowedTunnelSuffixes:[]};",
                typ="application/javascript",
            )
        if p.endswith("/smart-worker") and req.method == "GET":
            return await reply(
                {"available": True, "models": ["gemini-3.1-flash-lite", "gemma-4-31b-it"]}
            )
        if p.endswith("/guest-gemma"):
            if req.method == "GET":
                return await reply(
                    {
                        "guest": True,
                        "available": True,
                        "models": ["gemma-4-26b-a4b-it", "gemma-4-31b-it"],
                    }
                )
            assert "authorization" not in req.headers and req.post_data_json["guest_consent"]
            self.guests += 1
            return await reply(
                json.dumps(
                    {
                        "type": "done",
                        "model": req.post_data_json["cloud_model"],
                        "content": "Guest " + str(self.guests),
                        "tokens": 2,
                    }
                ),
                typ="application/x-ndjson",
            )
        if p.endswith("/axion_agent_tasks"):
            assert req.headers.get("authorization", "").startswith("Bearer ")
            if req.method == "POST":
                r = req.post_data_json
                self.tasks[r["id"]] = {**r, "rev": 0, "updated_at": "2026-01-01"}
                return await reply("", 201, "text/plain")
            key = q.get("id", [""])[0].removeprefix("eq.")
            if req.method == "PATCH":
                r = self.tasks[key]
                if q["rev"] != ["eq." + str(r["rev"])]:
                    return await reply([])
                r.update(req.post_data_json)
                state = r["state"]
                if not self.lost_write_ack and any(
                    entry["tool"] == "file.write" and entry["ok"] for entry in state["log"]
                ):
                    self.lost_write_ack = True
                    # The server committed the new file before the connection dropped.
                    return await route.abort()
                return await reply([{"rev": r["rev"]}])
            if req.method == "DELETE":
                self.tasks.pop(key)
                return await reply([{"id": key}])
            return await reply(self.tasks[key] if key else list(self.tasks.values()))
        if p.endswith("/axion_agent_memory"):
            if req.method == "POST":
                self.memory = req.post_data_json["note"]
            if req.method == "DELETE":
                self.memory = ""
            return await reply([{"note": self.memory}] if req.method == "GET" else "")
        if (
            (p == "/api/chat" or p.endswith("/smart-worker"))
            and req.method == "POST"
            and "bounded file workspace" in req.post_data_json["messages"][0]["content"]
        ):
            prompt = req.post_data_json["messages"][0]["content"]
            context = json.loads(prompt.split("\nCurrent task and observed DATA: ", 1)[1])
            actual = "qwen-fixture"
            assert req.headers.get("authorization", "").startswith("Bearer ")
            if p.endswith("/smart-worker"):
                actual = req.post_data_json["cloud_model"]
                self.cloud_steps.append(actual)
            else:
                assert req.headers.get("x-axion-session") == "fixture-scope"
            self.routes.append(actual)
            if "notes.md" in context["goal"]:
                count = len(context["observations"])
                if "Восстанови" in context["goal"] and count == 1 and actual == "qwen-fixture":
                    return await reply(
                        json.dumps(
                            {
                                "type": "done",
                                "model": actual,
                                "content": "<private-invalid>",
                                "tokens": 4,
                            }
                        ),
                        typ="application/x-ndjson",
                    )
                actions = [
                    ("file.write", {"path": "notes.md", "text": "Черновик"}),
                    (
                        "file.replace",
                        {"path": "notes.md", "find": "Черновик", "replacement": "Готово"},
                    ),
                    ("finish", {"summary": "Заметка готова."}),
                ]
                tool, args = actions[count]
                decision = dict(
                    plan=["Записать", "Обновить", "Проверить"],
                    outputs=["notes.md"],
                    step=count + 1,
                    tool=tool,
                    args=args,
                )
                return await reply(
                    json.dumps(
                        {
                            "type": "done",
                            "model": actual,
                            "content": json.dumps(decision, ensure_ascii=False),
                            "tokens": 6,
                        }
                    ),
                    typ="application/x-ndjson",
                )
            self.step += 1
            plan = ["Прочитать таблицу", "Записать отчёт", "Проверить"]
            if self.step == 1:
                step, tool, args = 1, "data.inspect", {"path": "input.csv"}
            elif self.step == 2:
                assert "records" in req.post_data_json["messages"][0]["content"]
                step, tool, args = 2, "file.write", {"path": "result.md", "text": "Черновик"}
            elif self.step in (3, 4):
                step, tool, args = (
                    2,
                    "file.replace",
                    {"path": "result.md", "find": "Черновик", "replacement": "Две строки данных"},
                )
            else:
                last = context["observations"][-1]
                assert last["tool"] == "file.replace" and last["ok"]
                assert (
                    json.loads(last["data"])["sha256"]
                    == hashlib.sha256("Две строки данных".encode()).hexdigest()
                )
                step, tool, args = 3, "finish", {"summary": "Отчёт сохранён."}
            decision = json.dumps(
                dict(plan=plan, outputs=["result.md"], step=step, tool=tool, args=args),
                ensure_ascii=False,
            )
            return await reply(
                json.dumps({"type": "done", "model": actual, "content": decision, "tokens": 9}),
                typ="application/x-ndjson",
            )
        return await super().route(route)


async def test_live_handoff(page, fixture, name, out):
    """Keep local inference available while routing only one task to a cloud model."""
    l = page.locator
    fixture.lookup = "online"
    await page.reload()
    await expect(l("#serverText")).to_have_text("Сервер онлайн")
    await expect(l(".assistant #agentPanel .agent-status")).to_have_text("Завершено")
    await page.set_viewport_size({"width": 360, "height": 800})

    async def set_policy(policy):
        await l("#openSide").click()
        await l("#settings").click()
        await l('[data-section="agent"]').click()
        await expect(l("#agentOptions")).to_be_enabled()
        await expect(l("#agentProfile")).to_have_value("balanced")
        await l("#agentApproval").select_option(policy)
        await l("#agentDefaults button[type=submit]").click()
        await expect(l("#agentSettingsMessage")).to_have_text("Настройки сохранены.")
        await expect(l("#agentApproval")).to_have_value(policy)
        await l("#prefs [data-close]").click()
        await expect(l("#prefs")).not_to_be_visible()
        if await l("#shade").is_visible():
            await l("#collapse").click()

    await set_policy("ask")
    await l("#workMode").select_option("agent")
    await l("#prompt").fill("Создай notes.md и обнови текст")
    await l("#send").click()
    status = l(".assistant #agentPanel .agent-status")
    await expect(status).to_have_text("Нужно подтверждение")
    current = list(fixture.tasks.values())[-1]
    assert current["state"]["files"] == {}
    await l("#agentPanel .agent-model").click()
    await expect(l("#modelList .ws-row").filter(has_text="Qwen4")).to_be_enabled()
    await l("#modelList .ws-row").filter(has_text="Gemini 3.1 Flash-Lite").click()
    await expect(l("#composerModelName")).to_have_text("Авто")
    await expect(l("#agentPanel .agent-model")).to_contain_text("Gemini 3.1 Flash-Lite")
    await expect(status).to_have_text("Нужно подтверждение")
    assert current["state"]["nextModel"] == "gemini-3.1-flash-lite"
    before_reload = fixture.routes.copy()
    await page.reload()
    await expect(l("#serverText")).to_have_text("Сервер онлайн")
    await expect(l("#agentPanel .agent-model")).to_contain_text("Gemini 3.1 Flash-Lite")
    await expect(status).to_have_text("Нужно подтверждение")
    assert fixture.routes == before_reload and current["state"]["files"] == {}
    await l("#workMode").select_option("agent")
    assert current["state"]["usage"]["requests"] == 1
    if name == "chromium":
        await page.screenshot(path=str(out / "agent-confirm.png"), animations="disabled")
    assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    dialogs = []

    async def consent(dialog):
        dialogs.append(dialog.message)
        if len(dialogs) == 1:
            await dialog.dismiss()
        else:
            await dialog.accept()

    page.on("dialog", consent)
    approve = l("#agentPanel .agent-continue")
    await approve.click()
    assert len(dialogs) == 1 and current["state"]["files"] == {}
    await approve.click()
    await expect(l("#agentPanel .agent-step")).to_contain_text("Изменить файл")
    assert current["state"]["files"]["notes.md"]["data"] == "Черновик"
    await l("#agentPanel .agent-inspect summary").click()
    await expect(l("#agentPanel .agent-before")).to_contain_text("Черновик")
    await expect(l("#agentPanel .agent-after")).to_contain_text("Готово")
    assert current["state"]["permissions"]["approval"] == "ask"
    await set_policy("all")
    await expect(status).to_have_text("Нужно подтверждение")
    await approve.click()
    await expect(status).to_have_text("Завершено")
    assert len(dialogs) == 2
    assert current["state"]["files"]["notes.md"]["data"] == "Готово"
    assert fixture.routes[-3:] == ["qwen-fixture", "gemini-3.1-flash-lite", "gemini-3.1-flash-lite"]
    await l("#prompt").fill("Ещё раз собери notes.md")
    await l("#send").click()
    await expect(l("#messages .assistant")).to_have_count(3)
    await expect(l("#messages .assistant").last.locator(".agent-status")).to_have_text("Завершено")
    next_task = list(fixture.tasks.values())[-1]
    assert next_task["state"]["permissions"]["approval"] == "all"
    assert next_task["state"]["limits"]["steps"] == 15
    assert fixture.routes[-3:] == ["qwen-fixture"] * 3 and len(dialogs) == 2
    await l("[data-agent-open]").first.click()
    await expect(l(".assistant").first.locator("#agentPanel .agent-files")).to_contain_text(
        "result.md"
    )
    assert len(fixture.tasks) == 3
    await page.evaluate("""() => {
        const network = window.fetch;
        let count = 0;
        window.fetch = async (url, opts) => {
            if (!String(url).endsWith('/api/chat') || ++count !== 2)
                return network(url, opts);
            await network(url, opts);
            document.documentElement.dataset.pauseReady = 'true';
            return new Promise((ok, reject) => opts.signal.addEventListener('abort',
                () => reject(opts.signal.reason), { once: true }));
        };
    }""")
    await l("#prompt").fill("Доработай notes.md")
    await l("#send").click()
    await expect(l("html")).to_have_attribute("data-pause-ready", "true")
    await l("#agentPanel").get_by_role("button", name="Пауза").click()
    await expect(status).to_have_text("Приостановлено")
    paused = list(fixture.tasks.values())[-1]
    assert paused["state"]["files"]["notes.md"]["data"] == "Черновик"
    await l("#agentPanel .agent-model").click()
    await l("#modelList .ws-row").filter(has_text="Gemma 4 31B").click()
    await l("#agentPanel").get_by_role("button", name="Продолжить").click()
    await expect(status).to_have_text("Завершено")
    assert paused["state"]["files"]["notes.md"]["data"] == "Готово"
    assert paused["state"]["usage"]["requests"] == 4
    assert [entry["tool"] for entry in paused["state"]["log"]] == ["file.write", "file.replace"]
    assert fixture.routes[-4:] == ["qwen-fixture"] * 2 + ["gemma-4-31b-it"] * 2
    assert len(dialogs) == 3

    await l("#prompt").fill("Восстанови notes.md")
    await l("#send").click()
    await expect(status).to_have_text("Нужна другая модель")
    failed = list(fixture.tasks.values())[-1]
    assert failed["state"]["usage"]["requests"] == 4
    assert failed["state"]["files"]["notes.md"]["data"] == "Черновик"
    assert "private-invalid" not in await l("#agentPanel").inner_text()
    await l("#agentPanel").scroll_into_view_if_needed()
    if name == "chromium":
        await page.screenshot(path=str(out / "agent-recovery.png"), animations="disabled")
    await l("#agentPanel .agent-model").click()
    await expect(l("#modelList .ws-row").filter(has_text="Qwen4")).to_have_count(0)
    await l("#modelList .ws-row").filter(has_text="Gemini 3.1 Flash-Lite").click()
    await expect(status).to_have_text("Можно продолжить")
    assert failed["state"]["usage"]["requests"] == 4
    await l("#agentPanel .agent-continue").click()
    await expect(status).to_have_text("Завершено")
    recovered = failed["state"]
    assert recovered["usage"]["requests"] == 6 and len(dialogs) == 3
    assert recovered["files"]["notes.md"]["data"] == "Готово"
    assert [entry["tool"] for entry in recovered["log"]] == ["file.write", "file.replace"]
    assert "nextModel" not in recovered and len(recovered["modelHistory"]) == 1


async def run(name, out):
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    out.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as pw:
        opts = {"headless": True}
        if name == "chromium":
            opts.update(executable_path=shutil.which("chromium"), args=["--no-sandbox"])
        browser = await getattr(pw, name).launch(**opts)
        ctx = await browser.new_context(viewport={"width": 1366, "height": 768})
        fixture = AgentFixture()
        await ctx.route("**/*", fixture.route)
        page = await ctx.new_page()
        page.set_default_timeout(6500)
        page.on("dialog", lambda dialog: dialog.accept())
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        l = page.locator
        base = f"http://127.0.0.1:{server.server_port}/Axion_AI/"
        try:
            await page.goto(base)
            await expect(l("#accountName")).to_have_text("Гостевой режим")
            await expect(l("#workMode")).to_be_disabled()
            for width, height in [
                (360, 800),
                (390, 844),
                (768, 1024),
                (1024, 768),
                (1280, 720),
                (1920, 1080),
            ]:
                await page.set_viewport_size({"width": width, "height": height})
                assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                await expect(l("#prompt")).to_be_visible()
                if name == "chromium" and width in [390, 1280]:
                    await page.screenshot(
                        path=str(out / f"home-{width}.png"), animations="disabled"
                    )
            for i in range(5):
                await l("#prompt").fill("Guest question")
                await l("#send").click()
                await expect(l(".assistant .body").last).to_have_text(f"Guest {i+1}")
            await expect(l("#signupDialog")).to_be_visible()
            await l("#signupContinue").click()
            await expect(l("#accountName")).to_have_text("Тестовый профиль")
            await expect(l("#workMode")).to_be_enabled()
            await l("#settings").click()
            await l('[data-section="agent"]').click()
            await expect(l("#agentOptions")).to_be_enabled()
            await expect(l("#agentApproval")).to_have_value("safe")
            await l("#agentProfile").select_option("balanced")
            await l("#agentDefaults button[type=submit]").click()
            await expect(l("#agentSettingsMessage")).to_have_text("Настройки сохранены.")
            if name == "chromium":
                await page.screenshot(path=str(out / "agent-settings.png"), animations="disabled")
            await l("#prefs [data-close]").click()
            await expect(l("#prefs")).not_to_be_visible()
            await l("#workMode").select_option("agent")
            await page.evaluate("""() => {
              const network = window.fetch;
              let requests = 0;
              window.fetch = async (url, opts) => {
                if (!String(url).endsWith('/api/chat') || !opts?.body?.includes('bounded file workspace'))
                  return network(url, opts);
                const count = ++requests;
                const response = await network(url, opts);
                if (count !== 3) return response;
                document.documentElement.dataset.awaitingAgentResponse = "true";
                return new Promise(() => {});
              };
            }""")
            await l("#agentFiles").set_input_files(
                {"name": "input.csv", "mimeType": "text/csv", "buffer": b"a,b\n1,2"}
            )
            await expect(l("#agentAttached")).to_contain_text("input.csv")
            await l("#prompt").fill("Подготовь result.md по input.csv")
            await l("#send").click()
            await expect(l("html")).to_have_attribute("data-awaiting-agent-response", "true")
            task = next(iter(fixture.tasks.values()))
            assert task["state"]["limits"]["steps"] == 15
            assert task["state"]["permissions"]["approval"] == "safe"
            spent = task["state"]["usage"].copy()
            assert fixture.lost_write_ack and spent["requests"] == 3
            assert task["state"]["files"]["result.md"]["data"] == "Черновик"
            await page.close()
            page = await ctx.new_page()
            page.set_default_timeout(6500)
            page.once("dialog", lambda dialog: dialog.accept())
            page.on("pageerror", lambda e: errors.append(str(e)))
            l = page.locator
            await page.goto(base)
            resume = l("#agentPanel").get_by_role("button", name="Продолжить")
            await expect(resume).to_be_disabled()
            await expect(resume).to_be_enabled(timeout=80000)
            assert fixture.step == 3 and task["state"]["usage"] == spent
            await resume.click()
            await expect(l("#agentPanel .agent-status")).to_have_text("Нужно подтверждение")
            assert (
                next(iter(fixture.tasks.values()))["state"]["files"]["result.md"]["data"]
                == "Черновик"
            )
            fixture.lookup = "offline"
            await page.reload()
            await expect(l("#agentPanel .agent-status")).to_have_text("Нужно подтверждение")
            await expect(l("#serverText")).to_have_text("Axion Cloud")
            await expect(l("#agentPanel .agent-unavailable")).to_contain_text("недоступна")
            await l("#agentPanel").get_by_role(
                "button", name="Сменить модель для продолжения"
            ).click()
            await l("#modelList .ws-row").filter(has_text="Gemini 3.1 Flash-Lite").click()
            assert fixture.cloud_steps == []
            await expect(l("#agentPanel")).to_contain_text("Gemini 3.1 Flash-Lite")
            await l("#agentPanel").get_by_role("button", name="Подтвердить действие").click()
            await expect(l("#agentPanel .agent-status")).to_have_text("Завершено")
            await expect(l(".assistant .body").last).to_contain_text("Отчёт сохранён.")
            async with page.expect_download() as downloaded:
                await l("#agentPanel").get_by_role("button", name="result.md", exact=False).click()
            path = await (await downloaded.value).path()
            assert Path(path).read_text() == "Две строки данных"
            await page.set_viewport_size({"width": 390, "height": 844})
            await l("#agentPanel").scroll_into_view_if_needed()
            assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth")
            if name == "chromium":
                await page.screenshot(path=str(out / "agent-mobile.png"), animations="disabled")
            assert not await l("#agentPanel .agent-log").evaluate("el=>el.open")
            final = task["state"]
            assert [(e["from"], e["to"]) for e in final["modelHistory"]] == [
                ("local", "gemini-3.1-flash-lite")
            ]
            assert fixture.cloud_steps == ["gemini-3.1-flash-lite"]
            assert (
                final["usage"]["requests"] == 5 and final["usage"]["reserved"] > spent["reserved"]
            )
            assert [e["tool"] for e in final["log"] if e["ok"]] == [
                "data.inspect",
                "file.write",
                "file.replace",
            ]
            assert fixture.step == 5 and not errors and not fixture.problems, (
                fixture.step,
                errors,
                fixture.problems,
            )
            await test_live_handoff(page, fixture, name, out)
            assert not errors and not fixture.problems, (errors, fixture.problems)
            print(
                name,
                browser.version,
                "passed: six viewports, guest signup, lost acknowledgement, tab recovery, retained budget, saved defaults, handoff with Kaggle online/offline, saved model on reload, invalid output recovery, refused consent, all policies, previous files and byte-exact download",
            )
        except Exception:
            print(
                "UI",
                await l("#noticeText").inner_text(),
                await l("#agentPanel").inner_text(),
                errors,
                fixture.problems,
                flush=True,
            )
            await page.screenshot(path=str(out / ("failure-" + name + ".png")))
            raise
        finally:
            await browser.close()
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--out", type=Path, default=Path("test-results/v6"))
    args = parser.parse_args()
    asyncio.run(run(args.browser, args.out))

"""Exercise Workspace v5 against local HTTP fixtures, including the actual smart-worker path."""

import argparse
import asyncio
import json
import os
import shutil
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright, expect
from browser import BackendFixture, Handler

MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemma-4-26b-a4b-it", "gemma-4-31b-it"]
NAMES = ["Gemini 3.5 Flash-Lite", "Gemini 3.1 Flash-Lite", "Gemma 4 26B-A4B", "Gemma 4 31B"]


class Cloud(BackendFixture):
    def __init__(self):
        super().__init__()
        self.lookup = "offline"
        self.calls = []
        self.cloud_error = False

    async def route(self, route):
        req = route.request
        path = urlparse(req.url).path
        if path.endswith("/config.js"):
            return await route.fulfill(
                content_type="application/javascript",
                body="""window.AXION_CONFIG={supabaseUrl:'https://fixture.supabase.co',publishableKey:'sb_publishable_test',allowedTunnelHosts:['compute.axion.test','second.axion.test'],allowedTunnelSuffixes:[]};""",
            )
        if path == "/functions/v1/guest-gemma" and req.method == "GET":
            return await route.fulfill(headers={"Access-Control-Allow-Origin":"*"},json={"available":True,"guest":True,"models":MODELS[-2:]})
        if path != "/functions/v1/smart-worker" or req.method == "OPTIONS":
            return await super().route(route)
        assert req.headers.get("authorization", "").startswith("Bearer ")
        headers = {"Access-Control-Allow-Origin": "*"}
        if req.method == "GET":
            return await route.fulfill(headers=headers, json={"available": True, "models": MODELS})
        data = req.post_data_json
        self.calls.append(data)
        if self.cloud_error:
            return await route.fulfill(status=429, headers=headers, json={"error": "model_quota"})
        selected = data["cloud_model"]
        actual = MODELS[-1] if selected == "auto" else selected
        assert actual in MODELS
        events = [
            {"type": "start", "model": actual},
            {"type": "delta", "content": "Ответ облака."},
            {"type": "done", "model": actual, "content": "Ответ облака.", "tokens": 5},
        ]
        await route.fulfill(
            headers=headers,
            content_type="application/x-ndjson",
            body="\n".join(map(json.dumps, events)),
        )


async def run(browser_name, out):
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    out.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as pw:
        launch = {"headless": True}
        if browser_name == "chromium":
            launch.update(
                executable_path=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium"),
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
        browser = await getattr(pw, browser_name).launch(**launch)
        context = await browser.new_context(viewport={"width": 1366, "height": 768})
        backend = Cloud()
        await context.route("**/*", backend.route)
        page = await context.new_page()
        page.set_default_timeout(6000)
        dismissals = []
        errors = []
        violations = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "console",
            lambda m: (
                violations.append(m.text) if m.type == "error" and "429" not in m.text else None
            ),
        )

        async def consent(dialog):
            dismissals.append(dialog.message)
            await dialog.accept()

        page.on("dialog", consent)
        l = page.locator

        async def nav(key):
            await page.evaluate("(key) => {location.hash='/'+key}",key)
            await expect(l("#layout")).to_have_attribute("data-section",key)

        async def shot(name):
            if browser_name == "chromium":
                await page.evaluate("document.getElementById('modulePage').scrollTop=0")
                if await l("#notice").is_visible() and not await l("dialog[open]").count():
                    await l("#dismiss").click()
                await page.evaluate("document.fonts.ready")
                await page.screenshot(path=str(out / (name + ".png")), animations="disabled")

        async def close(dialog):
            await l(dialog + " [data-close]").click()
            await expect(l(dialog)).to_be_hidden()

        checks = []
        try:
            base = f"http://127.0.0.1:{server.server_port}/Axion_AI/"
            await page.goto(base)
            await expect(l("#localStatus")).to_have_text("Сервер выключен")
            await expect(l("html")).to_have_attribute("data-interface","simple")
            await l("#settings").click();await l("[data-section=advanced]").click();await l("#interfaceMode").click();await close("#prefs")
            await shot("home-desktop")
            await l("#settings").click()
            await l("#theme").select_option("light")
            await close("#prefs")
            await shot("home-light")
            await l("#settings").click()
            await l("#theme").select_option("dark")
            await close("#prefs")
            await l("#composerModel").click()
            await expect(l(".explorer-row")).to_have_count(10)
            await l(".star").nth(3).click()
            await l("#modelStars").click()
            await expect(l(".explorer-row")).to_have_count(1)
            await close("#explorer")
            await nav("projects")
            await l("#modulePage input[type=text]").first.fill("Редакция")
            await page.get_by_role("button", name="Создать проект", exact=True).click()
            await page.get_by_label("Заметки", exact=True).fill("Локальные материалы")
            await page.get_by_role("button", name="Сохранить", exact=True).click()
            await shot("project")
            await nav("studio")
            await page.get_by_label("Positive prompt").fill("Лунный ландшафт")
            await page.get_by_role("button", name="Сохранить черновик").click()
            await shot("studio")
            await page.get_by_role("button", name="Видео", exact=True).click()
            await expect(page.get_by_label("FPS")).to_be_visible()
            await nav("agents")
            await shot("agents")
            await page.get_by_label("Системные инструкции").fill("Проверять источники.")
            await page.get_by_role("button", name="Сохранить черновик").click()
            await nav("research")
            await shot("research")
            await page.get_by_label("Вопрос", exact=True).fill("Исследование")
            await page.get_by_role("button", name="Подготовить запрос").click()
            await expect(l("#prompt")).to_have_value("Исследование")
            await nav("library")
            await page.get_by_label("Название", exact=True).fill("Проверка")
            await page.get_by_label("Текст запроса").fill("Оцени источники")
            await page.get_by_role("button", name="Сохранить шаблон").click()
            await page.get_by_role("button", name="Проверка Оцени источники").click()
            await expect(l("#prompt")).to_have_value("Оцени источники")
            assert not backend.calls and not backend.generations and not backend.problems
            checks.append(
                "Local drafts, navigation, favorites, research transfer, no tool or generation requests"
            )
            await l("#settings").click()
            await l("#settingsQuery").fill("Акцент")
            await l("#ws-accent").select_option("mint")
            await expect(l("html")).to_have_attribute("data-accent", "mint")
            await close("#prefs")
            await l("#settings").click()
            await l("[data-section=advanced]").click()
            await page.get_by_role("button", name="Восстановить оформление").click()
            await close("#prefs")
            await expect(l("html")).to_have_attribute("data-accent","violet")
            for w, h in [
                (360, 800),
                (390, 844),
                (768, 1024),
                (1024, 768),
                (1280, 720),
                (1920, 1080),
                (844, 390),
                (390, 410),
            ]:
                await page.set_viewport_size({"width": w, "height": h})
                for key in [
                    "home",
                    "studio",
                    "projects",
                    "agents",
                    "library",
                    "files",
                    "analytics",
                    "research",
                    "chats",
                ]:
                    await nav(key)
                    assert await page.evaluate(
                        "document.documentElement.scrollWidth<=innerWidth && (!document.getElementById('modulePage').clientWidth || document.getElementById('modulePage').scrollWidth<=document.getElementById('modulePage').clientWidth+1)"
                    ), (key, w)
                if w == 390 and h == 844:
                    await nav("home")
                    await shot("home-mobile")
            checks.append(
                "Six target layouts, landscape and short viewport, settings search and reset"
            )
            await page.set_viewport_size({"width": 1366, "height": 768})
            await nav("home")
            await l("#account").click()
            await l("#menuAuth").click();await l("#signupContinue").click()
            await expect(l("#accountName")).to_have_text("Тестовый профиль")
            await expect(l("#cloudStatus")).to_have_text("Доступно")
            for i, (ident, name) in enumerate(zip(["auto"] + MODELS, ["Auto"] + NAMES)):
                await l("#composerModel").click()
                if i == 0:
                    await shot("model-explorer")
                await l(".explorer-row .ws-row").filter(
                    has=l("strong", has_text=name)
                ).first.click()
                await l("#prompt").fill("Вопрос " + str(i))
                await l("#send").click()
                await expect(l(".assistant .body").last).to_have_text("Ответ облака.")
                await expect(l(".assistant .meta").last).to_contain_text(
                    NAMES[-1] if ident == "auto" else name
                )
                assert backend.calls[-1]["cloud_model"] == ident
            await l("#conversationSearch").click()
            await l("#chatQuery").fill("Вопрос 2")
            await l("#chatMatches button").first.click()
            async with page.expect_download() as dl:
                await l("#chatExport").select_option("md")
            assert (await dl.value).suggested_filename.endswith(".md")
            await shot("conversation")
            backend.cloud_error = True
            await l("#prompt").fill("Квота")
            await l("#send").click()
            await expect(l("#noticeText")).to_contain_text("Лимит выбранной модели")
            # The quota notice precedes the final history write. Navigation is locked until it finishes.
            await expect(l("#workMode")).to_be_enabled()
            await nav("analytics")
            await expect(l(".metric").first).to_contain_text("6")
            checks.append(
                "All four cloud models and Auto over smart-worker, actual response model, consent, quota, search, Markdown export and telemetry"
            )
            assert not errors, errors
            assert not violations, violations
            assert not backend.problems, backend.problems
            await nav("projects")
            await expect(l("#modulePage")).not_to_contain_text("Редакция")
            checks.append("Guest projects isolated from signed-in account")
            other = await context.new_page()
            await other.goto(base)
            await expect(other.locator("#accountName")).to_have_text("Тестовый профиль")
            await nav("home")
            await page.evaluate("""() => {
              const native = window.fetch;
              window.fetch = (url, opts) => {
                if (!String(url).endsWith('/smart-worker') || opts?.method !== 'POST') return native(url, opts);
                return Promise.resolve(new Response(new ReadableStream({ start(controller) {
                  controller.enqueue(new TextEncoder().encode(JSON.stringify({type:'delta',content:'Ответ до смены сессии'})+'\\n'));
                  opts.signal.addEventListener('abort', () => {
                    window.streamAborted = true;
                    controller.error(new DOMException('Session ended','AbortError'));
                  }, {once:true});
                }})));
              };
            }""")
            await l("#prompt").fill("Проверка смены аккаунта")
            await l("#send").click()
            await expect(l(".assistant .body").last).to_contain_text("Ответ до смены")
            await other.locator("#settings").click()
            await other.locator("[data-section=account]").click()
            await other.locator("#logout").click()
            await expect(l("#accountName")).to_have_text("Гостевой режим")
            await expect(l("#stop")).to_be_hidden()
            await expect(l("#messages")).not_to_contain_text("Ответ до смены сессии")
            assert await page.evaluate("window.streamAborted === true")
            assert not errors and not violations, (errors, violations)
            await other.close()
            checks.append(
                "Cross-tab sign-out aborts the active cloud stream and clears account content"
            )
            (out / (browser_name + "-workspace.json")).write_text(
                json.dumps(
                    {
                        "browser": browser.version,
                        "checks": checks,
                        "pageErrors": errors,
                        "console": violations,
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
            print(browser_name, checks)
        except Exception:
            await page.screenshot(path=str(out / ("failure-" + browser_name + ".png")))
            print("page", page.url, "errors", errors, "console", violations, flush=True)
            raise
        finally:
            await browser.close()
            server.shutdown()


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--browser", default="chromium")
    args.add_argument("--out", type=Path, default=Path("test-results/v5"))
    opts = args.parse_args()
    asyncio.run(run(opts.browser, opts.out))

// The only native function is a proposal. Providers cannot execute tools in this worker.
const properties = {
  plan: { type: 'array', items: { type: 'string' } },
  outputs: { type: 'array', items: { type: 'string' } },
  step: { type: 'integer' },
  tool: { type: 'string' },
  args_json: { type: 'string', description: 'JSON object containing tool arguments' },
};
const declaration = {
  name: 'axion_step',
  description: 'Propose one planned workspace operation for independent validation.',
  parameters: { type: 'object', properties, required: Object.keys(properties) },
};
export function nativeBody(openAI: boolean) {
  return openAI
    ? {
        tools: [{ type: 'function', function: declaration }],
        tool_choice: { type: 'function', function: { name: 'axion_step' } },
      }
    : {
        tools: [{ functionDeclarations: [declaration] }],
        toolConfig: {
          functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['axion_step'] },
        },
      };
}
export function encodeDecision(name: unknown, args: any) {
  if (
    name !== 'axion_step' ||
    !args ||
    typeof args.args_json !== 'string' ||
    args.args_json.length > 60000
  )
    throw Error('invalid_agent_call');
  return JSON.stringify({
    plan: args.plan,
    outputs: args.outputs,
    step: args.step,
    tool: args.tool,
    args: JSON.parse(args.args_json),
  });
}

// Loads the Blood core and hides the memory handling. All decisions are made in there.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let module;
let core;

async function start() {
  if (!module) {
    const reply = await fetch("actions_view.wasm");
    if (!reply.ok) throw new Error("actions_view.wasm is missing. Build it first, see the README.");
    module = await WebAssembly.compile(await reply.arrayBuffer());
  }
  core = (await WebAssembly.instantiate(module, {})).exports;
  if (core.__wasm_call_ctors) core.__wasm_call_ctors();
}

function run(bytes) {
  let room = 64 * 1024;
  const input = core.blood_alloc(bytes.length, 16) >>> 0;
  if (!input) throw new Error("The simulator ran out of memory.");
  new Uint8Array(core.memory.buffer).set(bytes, input);
  try {
    for (;;) {
      const output = core.blood_alloc(room, 16) >>> 0;
      if (!output) throw new Error("The simulator ran out of memory.");
      const size = core.simulate(input, bytes.length, output, room) >>> 0;
      // Memory may have grown during the call, so take a fresh view.
      const text = size <= room ? decoder.decode(new Uint8Array(core.memory.buffer, output, size)) : null;
      core.blood_free(output, room);
      if (text !== null) return JSON.parse(text);
      room = size;
    }
  } finally {
    core.blood_free(input, bytes.length);
  }
}

export async function simulate(request) {
  if (!core) await start();
  try {
    return run(encoder.encode(JSON.stringify(request)));
  } catch (error) {
    core = null; // A trapped instance cannot be used again.
    throw error;
  }
}

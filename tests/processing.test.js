const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const notices = [];
class Notice {
  constructor(message) {
    notices.push(message);
  }
  hide() {}
}

const load = Module._load;
Module._load = function (request, ...args) {
  if (request === "obsidian") {
    return { Plugin: class {}, PluginSettingTab: class {}, Notice };
  }
  return load.call(this, request, ...args);
};
const Plugin = require("../main.js");
Module._load = load;

function createPlugin() {
  const plugin = new Plugin();
  plugin.settings = {
    deepFlags: ["-d", "--deep"],
    verboseFlags: ["-v", "--verbose"],
    fastTarget: "local",
    deepTarget: "remote",
    debugMode: false
  };
  return plugin;
}

function createEditor(initial) {
  return {
    text: initial,
    getValue() { return this.text; },
    offsetToPos(offset) { return offset; },
    replaceRange(value, from, to) {
      this.text = this.text.slice(0, from) + value + this.text.slice(to);
    }
  };
}

test("active processing preserves edits before and after the target", async () => {
  const plugin = createPlugin();
  const editor = createEditor("Heading\n(scribe: topic)\nExisting");
  plugin.callAI = async () => {
    editor.text = "New heading\n" + editor.text + "\nWritten while waiting";
    return { content: "Generated" };
  };

  await plugin.processActiveEditor(editor, "note.md");

  assert.equal(editor.text, "New heading\nHeading\nGenerated\nExisting\nWritten while waiting");
});

test("multiple identical tags are processed at their own positions", async () => {
  const plugin = createPlugin();
  const editor = createEditor("First (scribe: topic)\nSecond (scribe: topic)\nEnd");
  let calls = 0;
  plugin.callAI = async () => {
    calls++;
    if (calls === 1) editor.text += "\nAdditional text";
    return { content: `Result ${calls}` };
  };

  await plugin.processActiveEditor(editor, "note.md");

  assert.equal(editor.text, "First Result 1\nSecond Result 2\nEnd\nAdditional text");
});

test("a modified rewrite target is not overwritten", async () => {
  const plugin = createPlugin();
  const editor = createEditor("Topic: original words (scribe: rewrite)");
  notices.length = 0;
  plugin.callAI = async () => {
    editor.text = "Topic: edited words (scribe: rewrite)";
    return { content: "Generated rewrite" };
  };

  await plugin.processActiveEditor(editor, "note.md");

  assert.equal(editor.text, "Topic: edited words (scribe: rewrite)");
  assert.ok(notices.some((message) => message.includes("Skipped")));
});

test("a removed tag does not cause a different identical tag to be replaced", async () => {
  const plugin = createPlugin();
  const editor = createEditor("First (scribe: topic)\nSecond (scribe: topic)");
  notices.length = 0;
  let calls = 0;
  plugin.callAI = async () => {
    calls++;
    if (calls === 1) editor.text = "First removed\nSecond (scribe: topic)";
    return { content: `Result ${calls}` };
  };

  await plugin.processActiveEditor(editor, "note.md");

  assert.equal(editor.text, "First removed\nSecond Result 2");
  assert.ok(notices.some((message) => message.includes("Skipped")));
});

test("vault processing applies each result to the latest file content", async () => {
  const plugin = createPlugin();
  const file = { path: "note.md" };
  let text = "(scribe: first)\n(scribe: second)";
  let calls = 0;
  plugin.app = {
    vault: {
      getMarkdownFiles: () => [file],
      read: async () => text,
      process: async (_file, update) => { text = update(text); }
    }
  };
  plugin.callAI = async () => {
    calls++;
    text += `\nEdit ${calls}`;
    return { content: `Result ${calls}` };
  };

  await plugin.processEntireVault();

  assert.equal(text, "Result 1\nResult 2\nEdit 1\nEdit 2");
});

test("vault processing skips changed targets without losing other edits", async () => {
  const plugin = createPlugin();
  const file = { path: "note.md" };
  let text = "(scribe: topic)\nNotes";
  notices.length = 0;
  plugin.app = {
    vault: {
      getMarkdownFiles: () => [file],
      read: async () => text,
      process: async (_file, update) => {
        text += "\nEdit immediately before update";
        text = update(text);
      }
    }
  };
  plugin.callAI = async () => {
    text = "(scribe: changed topic)\nNotes";
    return { content: "Generated" };
  };

  await plugin.processEntireVault();

  assert.equal(text, "(scribe: changed topic)\nNotes\nEdit immediately before update");
  assert.ok(notices.some((message) => message.includes("Skipped")));
});

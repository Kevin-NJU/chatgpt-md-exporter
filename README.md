# ChatGPT Markdown Exporter (In-Page)

这款Chrome扩展可以将当前ChatGPT对话的活动分支保存为Markdown文件，也可以将内容复制到剪贴板。支持普通标签页和Chrome应用窗口。

## 从GitHub Releases安装

1. 打开本仓库的Releases页面，在最新版本的Assets中下载ZIP压缩包并解压。
2. 在Chrome地址栏输入`chrome://extensions`并打开，启用右上角的「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择直接包含`manifest.json`的文件夹。
4. 刷新已打开的ChatGPT标签页，或重新打开应用窗口。点击「导出MD」或按`Alt+Shift+M`即可下载对话。

## 许可

本项目采用[MIT许可证](LICENSE)，允许使用、修改和分发。分发软件副本或其主要部分时，请保留版权声明和许可声明。

## Installation and usage

In Chrome, open `chrome://extensions`, enable Developer mode, select **Load unpacked**, and choose this directory. Reload existing ChatGPT tabs or reopen the `--app=https://chatgpt.com` window in the same profile.

- **⬇ 导出 MD** or **Alt+Shift+M** downloads the current conversation as `title-YYYY-MM-DD.md`.
- **📋** copies the Markdown. **⚙** saves the **含思考过程** preference. It defaults to off and applies to available reasoning summaries and commentary.
- The source link omits query parameters and fragments. Attachments appear by name and generated images use placeholders.

## Architecture

The startup scripts (`src/hook-main.js` in the `MAIN` world and `src/hook-iso.js` in the isolated world) capture the runtime Bearer token from ChatGPT's own authenticated requests and keep it in the isolated content-script state, while also relaying `pageshow` readiness events. When exporting, `src/parser.js` uses the captured token (or `/api/auth/session` if available) to fetch the full conversation tree from `/backend-api/conversation/{id}`.

`src/parser.js` follows the active branch and renders Markdown. ChatGPT's internal endpoints can change. If a request fails or the URL lacks a conversation ID, `src/dom-fallback.js` converts currently rendered messages. Unloaded turns and metadata may be missing in that mode. `src/ui.js` mounts the controls in a shadow root, observes direct changes to the document element, and saves preferences in extension storage with a localStorage fallback.

Run `node tests/selftest.mjs` for offline checks. Run `node tools/icons.mjs` to regenerate the PNGs. Both commands use Node built-ins.

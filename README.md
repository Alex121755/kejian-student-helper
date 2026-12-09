# 课间 · 伴学邦学生助手

放学前想看看今天还有什么要交？点一下 Chrome 工具栏里的绿色书本，就能在侧栏看课表、把文件拖到对应作业、记下下周的 Quiz。课间由学生开发，是伴学邦的非官方辅助工具。

**[下载 Chrome 安装包](https://github.com/Alex121755/kejian-student-helper/releases/latest/download/kejian-chrome.zip)**　·　[看 20 秒演示](docs/media/walkthrough.mp4)　·　[翻看学生使用手册](docs/student-guide.md)

## 第一次安装

准备一台装有 **Chrome 116 或更新版**的电脑，以及你自己的伴学邦学生账号。下载上方的 `kejian-chrome.zip`，整个安装过程都在 Chrome 和文件管理器里完成。

1. **下载。** 点上方「下载 Chrome 安装包」，把 `kejian-chrome.zip` 留在「下载」文件夹里，保持 ZIP 格式。
2. **拖进去。** 在 Chrome 地址栏输入 `chrome://extensions`，回车。打开右上角「开发者模式」，把刚下载的 ZIP 从文件夹**拖到这个页面中间**，松手。看到「课间」卡片就装好了。
3. **登录。** 欢迎页会自动打开。点「打开伴学邦并连接侧栏」，在伴学邦官网输入**你自己的学生账号和密码**。侧栏出现课程或作业，就可以用了。

![打开开发者模式，把 ZIP 拖进扩展管理页，看到课间卡片即已安装](docs/images/install.png)

下次使用时，点 Chrome 工具栏的**拼图 → 课间旁的图钉**。绿色书本就会留在工具栏，点它可以打开或收起侧栏。

<details>
<summary>拖 ZIP 没有反应，或者电脑已经自动解压了？</summary>

把解压后的文件夹放到「文档」等方便保留的位置。在同一个扩展管理页点「加载未打包的扩展程序」（部分版本叫「加载已解压的扩展程序」），选择打开后能看到 `manifest.json` 的那一层文件夹，然后按第 3 步登录。如果学校电脑上的开发者模式开关被锁定，请联系学校的设备管理员。

</details>

## 第一次交作业

打开「作业」，把文件拖到**对应作业那一行**。核对课程、作业标题和附件名，再点「确认提交」。看到「已提交」才算完成。刚拖错了可以移除文件或关闭确认框。

![把 PDF 拖到作业行的实际操作图](docs/images/submit-drop.png)

[看拖放、回执、Quiz 提醒和成绩试算的图文步骤 →](docs/student-guide.md)

## 数据和账号

密码在伴学邦官网输入。课间借用当前浏览器的登录状态，从伴学邦读取课程和作业。确认提交后，附件发往伴学邦服务器。GitHub 用于分发代码和安装包。

个人提醒按账号保存在这台浏览器里。系统通知可能显示你填写的事项和课程名称。换电脑或浏览器后需要重新添加个人提醒。课表采用上海时间，学校临时调课以通知为准。

## 更新与维护

- **从 1.2.1 起拖 ZIP 安装。** 下载新版 ZIP，再拖进同一个扩展管理页即可升级，个人提醒继续保留。
- **从文件夹加载。** 保留原文件夹和原来的加载方式。用新版文件覆盖原目录，再点扩展卡片上的重新加载按钮。如果你用的是早期 **1.2.0**，请从 [Releases](https://github.com/Alex121755/kejian-student-helper/releases/latest) 下载 **Source code (zip)**，用里面 `extension/` 的内容覆盖原目录，以保留原扩展标识和已有提醒。

维护者可以直接加载仓库中的 `extension/`，无需安装构建依赖。用 Python 3 运行 `python3 scripts/package.py` 生成可分发的 `dist/kejian-chrome.zip`。使用 Node.js 22.12 或更新版运行下面两项离线检查。

```sh
node tests/submission.mjs
node tests/reminders.mjs
```

想发给同学？[保存班级群分享图](docs/images/share-card.png)，或直接分享本仓库首页。

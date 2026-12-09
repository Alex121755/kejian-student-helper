const connect = document.querySelector('#connect');
const status = document.querySelector('#status');

chrome.tabs.getCurrent().then(tab => {
  connect.disabled = false;
  connect.addEventListener('click', async () => {
    connect.disabled = true;
    try {
      // Opening the side panel needs the user's click, before the first await.
      await chrome.sidePanel.open({windowId:tab.windowId});
    } catch {
      // Students can still open the panel later from the pinned toolbar icon.
    }
    try {
      await chrome.tabs.update(tab.id, {url:'https://student.banxuebang.com/'});
    } catch {
      status.textContent = '请再试一次，或从伴学邦官网完成登录后点工具栏的「课间」。';
      connect.disabled = false;
    }
  });
});

export const pickerHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Choose a device</title>
    <style>
      body { margin: 0; font: 13px/1.4 ui-sans-serif, system-ui, sans-serif; background: #111; color: #f5f5f5; }
      main { display: flex; min-height: 100vh; flex-direction: column; gap: 12px; padding: 16px; }
      h1 { margin: 0; font-size: 14px; }
      ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
      button { width: 100%; border: 1px solid #333; border-radius: 8px; background: #1c1c1c; color: inherit; padding: 10px 12px; text-align: left; cursor: pointer; }
      button:hover { border-color: #666; }
      .cancel { margin-top: auto; }
    </style>
  </head>
  <body>
    <main>
      <h1 id="title">Choose a device</h1>
      <ul id="devices"></ul>
      <button class="cancel" id="cancel" type="button">Cancel</button>
    </main>
    <script type="module" src="./device-picker.js"></script>
  </body>
</html>`;

export const pickerScript = `const title = document.querySelector('#title');
const list = document.querySelector('#devices');
const desktop = globalThis.desktop;
const payload = await desktop.pickerDevices();
title.textContent = payload.title;
if (!payload.devices.length) {
  const empty = document.createElement('li');
  empty.textContent = 'No devices are available.';
  list.append(empty);
} else {
  for (const device of payload.devices) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = device.label;
    button.addEventListener('click', () => desktop.chooseDevice(device.id));
    item.append(button);
    list.append(item);
  }
}
document.querySelector('#cancel').addEventListener('click', () => desktop.chooseDevice(''));
`;

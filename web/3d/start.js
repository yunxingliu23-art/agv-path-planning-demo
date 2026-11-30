const feedback = document.getElementById('scene-feedback');
const message = document.getElementById('scene-message');
document.getElementById('retry-map').addEventListener('click', () => window.location.reload());

async function start() {
  try {
    const { init } = await import('./viewer.js');
    await init();
    feedback.hidden = true;
  } catch (error) {
    console.error('3D 地图启动失败', error);
    message.textContent = '3D 地图加载失败。请重新加载，或打开 2D 地图继续演示。';
    document.getElementById('map-source').textContent = '3D 地图尚未载入';
    document.getElementById('status-text').textContent = '地图加载失败';
    document.getElementById('scene-recovery').hidden = false;
  }
}

start();

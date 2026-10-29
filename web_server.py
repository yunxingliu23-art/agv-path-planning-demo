"""启动 Web 演示：uvicorn + 自动打开浏览器。"""
import threading
import time
import webbrowser

import uvicorn

HOST, PORT = '127.0.0.1', 8000


def open_browser():
    time.sleep(1.5)
    webbrowser.open(f'http://{HOST}:{PORT}')


if __name__ == '__main__':
    threading.Thread(target=open_browser, daemon=True).start()
    uvicorn.run('web_backend:app', host=HOST, port=PORT, log_level='info')

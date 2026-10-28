"""运行桌面演示；可指定有限帧数用于冒烟检查。"""
import argparse
import pygame
from ui.app import App

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='AGV 路径规划演示')
    parser.add_argument('--frames', type=int, default=None, help='自动退出前运行的帧数')
    args = parser.parse_args()
    try:
        app = App()
        print('程序已启动：1200×820；关闭窗口退出。',flush=True)
        app.run(args.frames)
    finally:
        pygame.quit()
        print('程序正常退出。',flush=True)

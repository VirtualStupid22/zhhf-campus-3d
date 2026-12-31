"""Build and run the self-contained ZHHF Plan v2 campus preview locally."""
import argparse
import gzip
import hashlib
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "output"
PY = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def dependencies():
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm or not shutil.which("node"):
        raise RuntimeError("请安装 Node.js 22 或更高版本（含 npm）。")
    version = subprocess.check_output(["node", "-p", "process.versions.node.split('.')[0]"]).strip()
    if int(version) < 22:
        raise RuntimeError("请升级到 Node.js 22 或更高版本。")
    marker = Path("work/node_modules/.campus-deps")
    fingerprint = sha(Path("work/package-lock.json").read_bytes() + Path("work/package.json").read_bytes()
                      + sys.platform.encode() + version)
    if not marker.is_file() or marker.read_text() != fingerprint:
        print("正在安装网页依赖…", flush=True)
        run(npm, "ci", "--prefix", "work", "--prefer-offline", "--no-audit", "--no-fund")
        marker.write_text(fingerprint)
    if not PY.exists():
        print("正在创建项目专用 Python 环境…", flush=True)
        run(sys.executable, "-m", "venv", ".venv")
    required = Path("requirements.txt").read_text().strip()
    installed = subprocess.run([PY, "-I", "-c", "import websockets; print('websockets==' + websockets.__version__)"],
                               capture_output=True, text=True)
    if installed.returncode or installed.stdout.strip() != required:
        run(PY, "-m", "pip", "install", "--disable-pip-version-check", "-r", "requirements.txt")


def compile_campus(rebuild=False):
    OUT.mkdir(exist_ok=True)
    glb = OUT / "campus.glb"
    gz = OUT / "campus.glb.gz"
    if rebuild or not glb.is_file():
        print("正在编译华师珠海附中校园数据与 3D 模型…", flush=True)
        run("node", "scripts/build-campus-data.mjs")
        run("node", "scripts/build-glb.mjs")
    if not glb.is_file():
        raise RuntimeError("未生成 output/campus.glb，请检查 scripts/build-glb.mjs。")
    if rebuild or not gz.is_file() or gz.stat().st_mtime < glb.stat().st_mtime:
        gz.write_bytes(gzip.compress(glb.read_bytes()))


def main():
    parser = argparse.ArgumentParser(description="华中师范大学珠海附属中学 · Plan v2 本地校园漫游")
    parser.add_argument("--rebuild", action="store_true", help="重新运行本地数据与 GLB 编译器")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="构建并执行回归测试，不启动房间")
    mode.add_argument("--build", action="store_true", help="只构建网页")
    mode.add_argument("--no-open", action="store_true", help="启动服务，手动打开浏览器")
    mode.add_argument("--online", action="store_true", help="启动服务并拉起 Cloudflare 命名隧道供公网多人联机")
    parser.add_argument("--tunnel", default=os.getenv("CAMPUS_TUNNEL", "bd98fa1b-8fba-42fc-a1fd-365b64248419"),
                        help="Cloudflare 命名隧道 ID 或名称（配合 --online）")
    parser.add_argument("--public-url", default=os.getenv("CAMPUS_PUBLIC_URL", "https://zhhf.zlyang.dpdns.org/"),
                        help="公网访问地址提示（配合 --online）")
    args = parser.parse_args()
    if sys.version_info < (3, 10):
        raise RuntimeError("请安装 Python 3.10 或更高版本。")
    os.chdir(ROOT)
    dependencies()
    compile_campus(rebuild=args.rebuild)
    run("node", "src/pack.cjs")
    if args.check:
        run("node", "work/test-map.cjs")
        for test in ["football", "appearance", "mount", "chat", "conversations"]:
            run(PY, "-B", "online/test_" + test + ".py")
    elif not args.build:
        for port in (18784, 18785):
            with socket.socket() as sock:
                if sock.connect_ex(("127.0.0.1", port)) == 0:
                    raise RuntimeError(f"本机端口 {port} 已占用。如已启动本项目，刷新页面即可。")
        if args.online:
            cf = shutil.which("cloudflared")
            if not cf:
                raise RuntimeError("未找到 cloudflared，请确认已安装并加入 PATH。")
            print(f"公网联机地址: {args.public_url}", flush=True)
            print("访问历史面板（仅本机）: http://127.0.0.1:18786/", flush=True)
            print("按 Ctrl+C 一键关闭房间与 Cloudflare 隧道。", flush=True)
            tunnel_proc = subprocess.Popen([cf, "tunnel", "run", args.tunnel])
            try:
                run(PY, "-B", "online/preview.py")
            finally:
                if tunnel_proc.poll() is None:
                    tunnel_proc.terminate()
                    try:
                        tunnel_proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        tunnel_proc.kill()
        else:
            print("按 Ctrl+C 结束本地试玩。", flush=True)
            run(PY, "-B", "online/preview.py", *([] if args.no_open else ["--open"]))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(f"启动失败，{error}")

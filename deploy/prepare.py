"""Initialize or check one MockMate Compose installation. Never starts containers."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


class CheckError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise CheckError(message)


def init(root):
    template = (root / ".env.example").read_text(encoding="utf-8")
    for name in ("POSTGRES_PASSWORD", "JWT_SECRET"):
        template, count = re.subn(rf"^{name}=$", f"{name}={secrets.token_hex(32)}", template, flags=re.M)
        require(count == 1, f"模板中的 {name} 应仅出现一次且保持空白。")
    try:
        fd = os.open(root / ".env", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise CheckError(".env 已存在，已保留原文件。请直接执行 check。") from None
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        f.write(template)
    print("已生成 .env。请单独备份，不要发送文件内容。")


def validate(config, https, live):
    services = config["services"]
    db, api, web = (services[name] for name in ("postgres", "api", "nginx"))
    env = api["environment"]
    password = db["environment"]["POSTGRES_PASSWORD"]
    require(re.fullmatch(r"[0-9a-fA-F]{32,}", password), "数据库密码请使用至少 32 位的随机十六进制字符串。")
    require(len(env["JWT_SECRET"]) >= 32 and password != env["JWT_SECRET"], "JWT_SECRET 需要独立生成，至少 32 个字符。")
    require(not env.get("ADMIN_EMAILS"), "请清空 ADMIN_EMAILS，注册并核实本人账号后用 set-role 授权。")
    require(not api.get("ports") and not db.get("ports"), "不应直接发布 API 或数据库端口。")
    for key, low, high in (("SESSION_TIMEOUT_MINUTES", 1, 1440), ("AI_DAILY_QUOTA", 0, 1000000),
                           ("ADVANCE_RATE_LIMIT", 1, 2**53 - 1)):
        value = str(env[key])
        require(value.isdecimal() and low <= int(value) <= high, f"{key} 不在允许的整数范围。")
    key = env.get("AI_API_KEY") or ""
    require(key == key.strip() and bool(key) == live, "模型配置与预期不符。私有验收请清空 AI_API_KEY，核对真实模型需指定 --live。")
    if live:
        url = urlsplit(env["AI_BASE_URL"])
        require(url.scheme == "https" and url.hostname and not url.username and not url.query and not url.fragment,
                "请确认 AI_BASE_URL 为服务商的 HTTPS 接口基址。")
        require(env["AI_MODEL"].strip(), "AI_MODEL 不能为空。")
    ports = web["ports"]
    http = next((p for p in ports if p["target"] == 80), None)
    require(http and http.get("protocol", "tcp") == "tcp", "缺少 Nginx HTTP 端口。")
    if https:
        require(len(ports) == 2 and http.get("host_ip") == "0.0.0.0" and str(http["published"]) == "80"
                and any(p["target"] == 443 and str(p["published"]) == "443" for p in ports),
                "HTTPS 模式需要 HTTP_BIND=0.0.0.0、HTTP_PORT=80 及 443 端口。")
        domain = web["environment"]["SERVER_NAME"]
        require(len(domain) <= 253 and "." in domain and all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
            for label in domain.split(".")), "SERVER_NAME 只能填小写域名，不含协议、路径或端口。")
        return domain
    require(len(ports) == 1 and http.get("host_ip") == "127.0.0.1"
            and 1 <= int(http["published"]) <= 65535, "私有模式请保持 HTTP_BIND=127.0.0.1 并只发布一个端口。")
    return None


def check(https, live, ports):
    env = ROOT / ".env"
    require(env.is_file() and not env.is_symlink(), "缺少普通文件 .env，首次安装请运行 init。")
    require(os.name != "posix" or not (env.stat().st_mode & 0o077), "请先执行 chmod 600 .env。")
    args = ["docker", "compose", "--env-file", ".env", "-f", "docker-compose.yml"]
    if https:
        args.extend(["-f", "docker-compose.https.yml"])
    # Compose expands secrets in config. Never relay stdout or stderr, even on failure.
    result = subprocess.run(args + ["config", "--format", "json"], cwd=ROOT, capture_output=True, timeout=30)
    require(result.returncode == 0, "Compose 无法解析配置。请核查 .env、Compose 插件和部署模式。")
    config = json.loads(result.stdout)
    domain = validate(config, https, live)
    if domain:
        cert = Path("/etc/letsencrypt/live") / domain
        for file in ("fullchain.pem", "privkey.pem"):
            require((cert / file).is_file() and os.access(cert / file, os.R_OK), f"证书目录中缺少可读的 {file}。")
    require(subprocess.run(["docker", "info"], capture_output=True, timeout=20).returncode == 0,
            "无法连接 Docker 服务，请检查服务状态与权限。")
    if ports:
        for p in config["services"]["nginx"]["ports"]:
            port = int(p["published"])
            try:
                with socket.socket() as s:
                    s.bind((p.get("host_ip") or "0.0.0.0", port))
            except OSError:
                raise CheckError(f"端口 {port} 已占用或不可用。请先核实用途，不要停止其他网站。") from None
    print("预检通过。", "HTTPS" if https else "本机访问", "真实模型配置" if live else "Mock AI",
          "已检查端口空闲" if ports else "未检查端口占用", sep=" / ")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("init", help="仅首次生成 .env，不覆盖已有文件")
    preflight = commands.add_parser("check", help="检查配置和 Docker，不启动服务")
    preflight.add_argument("--https", action="store_true", help="同时检查 HTTPS 配置和证书文件")
    preflight.add_argument("--live", action="store_true", help="预期为真实模型，不发送模型请求")
    preflight.add_argument("--ports", action="store_true", help="仅首次启用端口时检查占用")
    options = parser.parse_args()
    try:
        if options.action == "init":
            init(ROOT)
        else:
            check(options.https, options.live, options.ports)
    except (KeyError, TypeError, ValueError, subprocess.TimeoutExpired, OSError):
        sys.exit("预检未完成。请检查目录权限、Docker 及 Compose 插件是否可用、配置文件是否完整。")
    except CheckError as error:
        sys.exit(str(error))

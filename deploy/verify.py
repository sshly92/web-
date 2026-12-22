"""Read-only smoke test of the Nginx entry point. No account or AI calls."""
import argparse
from http.client import HTTPConnection, HTTPSConnection, HTTPException
import json
import re
import sys
from urllib.parse import urlsplit

DEEP_LINK = "/jobs?job=backend"


def fetch(address, path, status=200):
    connection = HTTPSConnection if address.scheme == "https" else HTTPConnection
    client = connection(address.hostname, address.port, timeout=12)
    try:
        client.request("GET", path)
        response = client.getresponse()
        if response.status != status:
            raise ValueError(f"{path} 返回 {response.status}，预期 {status}。")
        return response.headers, response.read(2 * 1024 * 1024)
    finally:
        client.close()


def verify(origin, live=False):
    url = urlsplit(origin)
    if not url.hostname or url.username is not None or url.path not in ("", "/") or url.query or url.fragment:
        raise ValueError("请填写站点根地址，不要携带账号、路径或参数。")
    if url.scheme == "https" and url.port is None:
        headers, _ = fetch(urlsplit("http://" + url.hostname), DEEP_LINK, 301)
        if headers.get("Location") != "https://" + url.hostname + DEEP_LINK:
            raise ValueError("检查 HTTP 跳转后的域名、路径和查询参数。")
        print("通过　HTTP 301 保留路径和参数")
    elif url.scheme != "http" or url.hostname not in ("127.0.0.1", "localhost"):
        raise ValueError("仅支持本机 HTTP 测试地址或标准端口 HTTPS 域名。")
    _, body = fetch(url, "/api/health")
    health = json.loads(body)
    expected = "openai-compatible" if live else "mock"
    if not isinstance(health, dict) or health.get("status") != "ok" or health.get("ai") != expected:
        raise ValueError(f"请检查数据库状态与实际模型模式，预期为 {expected}。")
    print("通过　API、数据库连接及模型模式", expected)
    headers, html = fetch(url, DEEP_LINK)
    script = re.search(rb'<script[^>]+src="/?(main[-.a-zA-Z0-9_]*\.js)"', html)
    if headers.get_content_type() != "text/html" or b"<app-root" not in html or not script:
        raise ValueError("岗位深链接没有返回 Angular 应用入口。")
    headers, data = fetch(url, "/" + script.group(1).decode("ascii"))
    if not data.strip() or headers.get_content_type() not in ("text/javascript", "application/javascript"):
        raise ValueError("前端主脚本缺失或返回了不正确的内容类型。")
    print("通过　岗位深链接和前端主脚本。请继续实测登录、流式问答和报告。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", nargs="?", default="http://127.0.0.1:8080")
    parser.add_argument("--live", action="store_true", help="核对真实模型模式，不发起付费调用")
    args = parser.parse_args()
    try:
        verify(args.origin, args.live)
    except (OSError, HTTPException, json.JSONDecodeError, UnicodeError):
        sys.exit("检查失败。请核对服务状态、网络、域名、证书和健康接口响应。")
    except ValueError as error:
        sys.exit(str(error))

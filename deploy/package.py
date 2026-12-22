"""Create a teammate handoff without including development credentials or database files."""
import argparse
import gzip
import hashlib
import io
from pathlib import Path
import re
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs" / "开发记录"
EXACT = """
.dockerignore .env.example docker-compose.yml docker-compose.https.yml
deploy/nginx/app.conf deploy/nginx/default.conf deploy/nginx/proxy.conf deploy/nginx/https.conf.template
deploy/prepare.py deploy/verify.py
server/Dockerfile server/package.json server/package-lock.json server/tsconfig.json
server/scripts/migrate.ts server/scripts/set-role.ts
web/Dockerfile web/package.json web/package-lock.json web/angular.json
web/tsconfig.json web/tsconfig.app.json web/tsconfig.spec.json
web/public/favicon.ico web/public/favicon.svg
""".split()
SOURCE = {"server/src": (".ts",), "server/drizzle": (".sql", ".json"),
          "web/src": (".ts", ".html", ".css")}
EXTRAS = {"README.md": DOCS / "部署交接说明.md", "GUIDE.md": DOCS / "服务器首次部署指南.md",
          "CHECKLIST.md": DOCS / "部署验收回执.md", "demo-resume.md": ROOT / "deploy/demo-resume.md"}


def read_file(path):
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"必须是普通文件：{path.name}")
    data = path.read_bytes()
    if re.search(rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[a-zA-Z0-9_-]{24,}"
                 rb"|(?im:^[ \t]*(?:POSTGRES_PASSWORD|JWT_SECRET|AI_API_KEY|ADMIN_EMAILS)[ \t]*=[ \t]*\S+)", data):
        raise ValueError(f"文件疑似含密钥或账号信息，已停止打包：{path.name}")
    return data


def source_archive():
    files = [ROOT / name for name in EXACT]
    for folder, extensions in SOURCE.items():
        for path in (ROOT / folder).rglob("*"):
            if any(part.startswith(".") or part == "node_modules" for part in path.relative_to(ROOT).parts):
                continue
            if path.is_file() and path.suffix in extensions and not path.name.endswith(".spec.ts"):
                files.append(path)
    target = io.BytesIO()
    with gzip.GzipFile(fileobj=target, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as archive:
            for path in sorted(files):
                data = read_file(path)
                info = tarfile.TarInfo(path.relative_to(ROOT).as_posix())
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
    return target.getvalue()


def package(destination):
    files = {name: read_file(path) for name, path in EXTRAS.items()}
    files["mockmate.tar.gz"] = source_archive()
    files["SHA256SUMS"] = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n"
                                  for name, data in files.items()).encode("ascii")
    # Exclusive creation avoids replacing an earlier handoff by mistake.
    with zipfile.ZipFile(destination, "x") as output:
        for name, data in files.items():
            output.writestr(zipfile.ZipInfo(f"MockMate-deploy/{name}"), data, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(destination) as result:
        if result.testzip() is not None:
            raise ValueError("ZIP 校验未通过。")
    print(destination, hashlib.sha256(destination.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="新 ZIP 文件路径")
    package(parser.parse_args().destination)

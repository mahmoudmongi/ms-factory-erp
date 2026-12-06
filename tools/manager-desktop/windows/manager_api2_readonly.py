#!/usr/bin/env python3
"""Read-only Manager.io Desktop API2 collector.

The token is read only from MANAGER_API_KEY. This tool never writes to Manager
and never uploads data to MS Factory ERP. It discovers the API2 schema or saves
one explicitly selected GET endpoint response for offline review.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from urllib.parse import urlparse


def fail(message: str, code: int = 2) -> None:
    print(f"ERROR: {message}", file=sys.stderr)
    raise SystemExit(code)


def validate_base_url(value: str) -> str:
    value = value.strip().rstrip("/")
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        fail("اكتب رابط API2 كاملًا كما يظهر في Manager.")
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "http" and host not in {"127.0.0.1", "localhost", "::1"}:
        fail("الاتصال عبر HTTP مسموح فقط بعنوان الجهاز المحلي. استخدم HTTPS للاتصال البعيد.")
    if not parsed.path.rstrip("/").endswith("/api2") and parsed.path.rstrip("/") != "/api2":
        fail("الرابط يجب أن ينتهي بـ /api2.")
    return value


def request_json(url: str, token: str, timeout: int = 30):
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "X-API-KEY": token,
            "User-Agent": "MS-Factory-ERP-Manager-ReadOnly/0.1",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw = response.read()
            charset = response.headers.get_content_charset() or "utf-8"
            text = raw.decode(charset)
            try:
                return json.loads(text), response.status
            except json.JSONDecodeError:
                fail("استجابة Manager ليست JSON. تأكد أن الرابط هو API2 وليس صفحة الويب.")
    except urllib.error.HTTPError as exc:
        # Never print request headers or the token.
        body = exc.read(1200).decode("utf-8", errors="replace")
        fail(f"Manager API أعاد HTTP {exc.code}. راجع صلاحية Access Token والرابط. تفاصيل مختصرة: {body}")
    except urllib.error.URLError as exc:
        fail(f"تعذر الاتصال بـ Manager: {exc.reason}. تأكد أن البرنامج مفتوح وأن رابط API2 صحيح.")
    except TimeoutError:
        fail("انتهت مهلة الاتصال بـ Manager.")


def schema_paths(document):
    if not isinstance(document, dict):
        return []
    paths = document.get("paths")
    if not isinstance(paths, dict):
        return []
    found = []
    for path, methods in paths.items():
        if not isinstance(methods, dict):
            continue
        verbs = [verb.upper() for verb in methods if verb.lower() in {"get", "post", "put", "patch", "delete"}]
        if verbs:
            found.append({"path": path, "methods": verbs})
    return sorted(found, key=lambda item: item["path"])


def main():
    parser = argparse.ArgumentParser(description="جامع قراءة فقط لواجهة Manager Desktop API2")
    parser.add_argument("--base-url", required=True, help="رابط API2 الكامل كما يظهر في Manager")
    parser.add_argument("--discover", action="store_true", help="قراءة مخطط API2 وعرض مسارات GET")
    parser.add_argument("--path", help="مسار واحد للقراءة، مثل /customers")
    parser.add_argument("--query", action="append", default=[], help="معامل URL بصيغة key=value ويمكن تكراره")
    parser.add_argument("--out", default="manager-api2-export", help="مجلد حفظ النتائج")
    args = parser.parse_args()

    if bool(args.discover) == bool(args.path):
        fail("اختر --discover أو --path فقط.")
    token = os.environ.get("MANAGER_API_KEY", "").strip()
    if not token:
        fail("لم يتم العثور على MANAGER_API_KEY. عيّنه في جلسة PowerShell دون وضعه في سطر الأوامر.")
    base_url = validate_base_url(args.base_url)
    output_dir = Path(args.out)
    output_dir.mkdir(parents=True, exist_ok=True)

    if args.discover:
        data, status = request_json(base_url, token)
        routes = schema_paths(data)
        stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        target = output_dir / f"api2-schema-{stamp}.json"
        target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"نجح الاتصال (HTTP {status}). تم حفظ مخطط API2 محليًا: {target}")
        if routes:
            print("\nمسارات GET المكتشفة:")
            for route in routes:
                if "GET" in route["methods"]:
                    print(f"  {route['path']}")
        else:
            print("لم أتعرف على بنية OpenAPI القياسية؛ احتفظت بالاستجابة الخام لمراجعتها.")
        return

    route = args.path.strip()
    if not route.startswith("/") or route.startswith("//") or ".." in route.split("/"):
        fail("المسار يجب أن يبدأ بشرطة / وألا يحتوي على مقاطع صعود ../")
    query = {}
    for pair in args.query:
        if "=" not in pair:
            fail(f"معامل غير صالح: {pair}. استخدم key=value.")
        key, value = pair.split("=", 1)
        query[key] = value
    url = base_url + route
    if query:
        url += "?" + urllib.parse.urlencode(query)
    data, status = request_json(url, token)
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", route.strip("/")) or "root"
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = output_dir / f"{safe_name}-{stamp}.json"
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    count = len(data) if isinstance(data, list) else None
    suffix = f" عدد السجلات الظاهر: {count}." if count is not None else ""
    print(f"نجح طلب GET (HTTP {status}). تم حفظ الاستجابة محليًا: {target}.{suffix}")
    print("لم يتم تعديل Manager أو إرسال أي بيانات إلى الإنترنت.")


if __name__ == "__main__":
    main()

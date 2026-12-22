#!/usr/bin/env python3
"""MS Factory ERP multi-agent orchestrator (stdlib only).

Runs one or more specialized agents as independent OpenHands child
conversations. This is the supported delegation path in runtimes where the
in-process `task` tool cannot execute sub-agent actions because interactive
confirmation is unavailable.

Usage:
  python3 .agents/orchestrator/run_agent.py --list
  python3 .agents/orchestrator/run_agent.py --agent project-architect --task "..."
  python3 .agents/orchestrator/run_agent.py --batch tasks.json
  python3 .agents/orchestrator/run_agent.py --review report.md

Environment:
  SESSION_API_KEY        required (agent-server session key)
  AGENT_SERVER_URL       default http://localhost:60000
  MS_FACTORY_PROJECT_DIR default /workspace/project/ms-factory-erp
  OH_CONVERSATIONS_PATH  default /var/openhands/conversations
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

SERVER = os.environ.get("AGENT_SERVER_URL", "http://localhost:60000").rstrip("/")
SESSION_KEY = os.environ.get("SESSION_API_KEY") or os.environ.get("OH_SESSION_API_KEYS_0", "")
PROJECT_DIR = os.environ.get("MS_FACTORY_PROJECT_DIR", "/workspace/project/ms-factory-erp")
CONVERSATIONS_PATH = os.environ.get("OH_CONVERSATIONS_PATH", "/var/openhands/conversations")


def api(path, method="GET", data=None, timeout=60):
    if not SESSION_KEY:
        raise RuntimeError("SESSION_API_KEY is required")
    headers = {"X-Session-API-Key": SESSION_KEY, "Content-Type": "application/json"}
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(SERVER + path, headers=headers, method=method, data=body)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.load(response)


def _latest_event_mtime(conversation_id):
    events_dir = os.path.join(CONVERSATIONS_PATH, conversation_id, "events")
    try:
        stamps = [
            os.path.getmtime(os.path.join(events_dir, name))
            for name in os.listdir(events_dir)
        ]
        return max(stamps) if stamps else 0
    except OSError:
        return 0


def discover_parent(explicit=None):
    if explicit:
        return explicit, api(f"/api/conversations/{explicit}")
    try:
        candidates = [
            d for d in os.listdir(CONVERSATIONS_PATH)
            if os.path.isdir(os.path.join(CONVERSATIONS_PATH, d))
        ]
    except FileNotFoundError:
        candidates = []
    scored = []
    for cid in candidates:
        try:
            conversation = api(f"/api/conversations/{cid}")
        except Exception:
            continue
        if not (conversation.get("agent") or {}).get("llm"):
            continue
        active = 1 if conversation.get("execution_status") in ("running", "idle") else 0
        scored.append((active, _latest_event_mtime(cid), cid, conversation))
    if scored:
        scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
        return scored[0][2], scored[0][3]
    raise RuntimeError("Could not discover a parent conversation; pass --parent")


def load_agents():
    data = api("/api/sub-agents", "POST", {
        "load_user": False,
        "load_project": True,
        "load_builtin": False,
        "project_dir": PROJECT_DIR,
    })
    return {a["name"]: a for a in data.get("agents", [])}


def load_skills():
    data = api("/api/skills", "POST", {
        "load_public": False,
        "load_user": False,
        "load_project": True,
        "load_org": False,
        "load_registered_marketplaces": False,
        "project_dir": PROJECT_DIR,
    })
    return {s["name"]: s for s in data.get("skills", [])}


def build_agent(base_llm, include_default_tools, agent_def, skills):
    names = ["agents"] + [n for n in agent_def.get("skills", []) if n != "agents"]
    resolved = []
    for name in names:
        skill = skills.get(name)
        if not skill:
            continue
        resolved.append({
            "name": skill["name"],
            "content": skill["content"],
            "source": skill.get("source"),
            "description": skill.get("description"),
            "is_agentskills_format": skill.get("is_agentskills_format", False),
        })
    return {
        "kind": "Agent",
        "llm": base_llm,
        "tools": [{"name": t, "params": {}} for t in agent_def.get("tools", [])],
        "agent_context": {
            "skills": resolved,
            "load_user_skills": False,
            "load_public_skills": False,
            "load_project_skills": False,
            "disabled_skills": ["setup-pr-review"],
            "system_message_suffix": agent_def.get("system_prompt", ""),
        },
        "include_default_tools": include_default_tools,
        "tool_concurrency_limit": 1,
    }


def run_one(base_llm, include_default_tools, agent_def, skills, task, max_iterations, timeout):
    started = time.time()
    try:
        payload = {
            "workspace": {"kind": "LocalWorkspace", "working_dir": PROJECT_DIR},
            "agent": build_agent(base_llm, include_default_tools, agent_def, skills),
            "confirmation_policy": {"kind": "NeverConfirm"},
            "max_iterations": max_iterations,
            "stuck_detection": False,
            "autotitle": False,
            "worktree": False,
            "initial_message": {
                "role": "user",
                "content": [{"type": "text", "text": task}],
                "run": True,
            },
        }
        created = api("/api/conversations", "POST", payload, timeout=90)
        cid = created.get("id")
        status = created.get("execution_status", "idle")
        while status not in ("finished", "error", "stuck", "stopped"):
            if time.time() - started > timeout:
                status = "timeout"
                break
            time.sleep(3)
            status = api(f"/api/conversations/{cid}").get("execution_status", "unknown")
        response = ""
        try:
            response = api(f"/api/conversations/{cid}/agent_final_response").get("response", "")
        except Exception:
            pass
        return {
            "agent": agent_def["name"],
            "conversation_id": cid,
            "status": status,
            "elapsed_seconds": round(time.time() - started, 1),
            "response": response,
        }
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "ignore")[:2000]
        return {
            "agent": agent_def["name"],
            "conversation_id": None,
            "status": "create_failed",
            "elapsed_seconds": round(time.time() - started, 1),
            "response": "",
            "error": f"HTTP {exc.code}: {detail}",
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "agent": agent_def["name"],
            "conversation_id": None,
            "status": "error",
            "elapsed_seconds": round(time.time() - started, 1),
            "response": "",
            "error": str(exc),
        }


def main():
    parser = argparse.ArgumentParser(description="Run MS Factory ERP specialized agents.")
    parser.add_argument("--agent", help="Agent name (see --list)")
    parser.add_argument("--task", help="Task text for --agent")
    parser.add_argument("--batch", help="JSON file mapping agent name -> task")
    parser.add_argument("--review", help="File with a report for independent-reviewer")
    parser.add_argument("--parent", help="Parent conversation id (LLM settings)")
    parser.add_argument("--max-iterations", type=int, default=20)
    parser.add_argument("--timeout", type=int, default=300)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--list", action="store_true")
    args = parser.parse_args()

    if not SESSION_KEY:
        sys.exit("SESSION_API_KEY is required")

    agents = load_agents()
    if args.list:
        for name in sorted(agents):
            print(f"{name}\t{agents[name].get('description', '')[:120]}")
        return

    parent_id, parent = discover_parent(args.parent)
    parent_agent = parent.get("agent") or {}
    base_llm = parent_agent.get("llm")
    if not base_llm:
        sys.exit("Parent conversation has no LLM settings")
    include_default_tools = parent_agent.get("include_default_tools", [])

    skills = load_skills()
    jobs = []
    if args.review:
        with open(args.review, encoding="utf-8") as handle:
            report = handle.read()
        jobs.append((
            "independent-reviewer",
            "Review the following multi-agent report independently. Verify every claim, "
            "identify gaps, security/business-logic risks, unauthorized changes, and test-quality "
            "issues. Return the required verdict and findings with evidence.\n\n" + report,
        ))
    if args.batch:
        with open(args.batch, encoding="utf-8") as handle:
            jobs.extend(json.load(handle).items())
    if args.agent and args.task:
        jobs.append((args.agent, args.task))
    if not jobs:
        sys.exit("Provide --agent/--task, --batch, or --review")

    unknown = [name for name, _ in jobs if name not in agents]
    if unknown:
        sys.exit(f"Unknown agents: {unknown}. Available: {sorted(agents)}")

    results = []
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        futures = {
            pool.submit(
                run_one, base_llm, include_default_tools, agents[name], skills,
                task, args.max_iterations, args.timeout,
            ): name
            for name, task in jobs
        }
        for future in as_completed(futures):
            results.append(future.result())
    results.sort(key=lambda item: item["agent"])

    if args.json:
        print(json.dumps({"parent": parent_id, "results": results}, ensure_ascii=False, indent=2))
    else:
        print(f"parent: {parent_id}")
        for result in results:
            print(f"\n===== {result['agent']} | {result['status']} | {result['elapsed_seconds']}s | {result['conversation_id']} =====")
            if result.get("error"):
                print("ERROR:", result["error"])
            print(result.get("response", ""))


if __name__ == "__main__":
    main()

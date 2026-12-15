# すぐの同期：スマホで押した習慣・書いたお金を、5 分ごとに PC の秘密基地へ入れる（2026-12-15 ボスが A 案に決めた）
# 1) node bridge/watch.js check で Google をのぞく（Claude は使わない）。何も無ければここで終わり
# 2) 有れば claude.exe -p に、DB（habitlog/日付・money/spend）への書きこみをたのむ
# 3) 書けたら node bridge/watch.js ack で Google の印を片づける（書けなければ次の回にもう一度）
# Windows のタスク スケジューラーが 5 分ごとに pythonw で動かす。PC がついている間だけ
import datetime, json, os, subprocess, sys, tempfile

HOME = r"C:\Users\HARUKI"
CLAUDE = os.path.join(HOME, r".local\bin\claude.exe")
URL = "https://claude.ai/artifact/Ciey69LyTFuG2nBbphzi8d"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WATCH_JS = os.path.join(ROOT, "bridge", "watch.js")
LOGDIR = os.path.join(ROOT, "logs")
LOG = os.path.join(LOGDIR, "watch.log")
LOCK = os.path.join(LOGDIR, "watch.lock")
NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def log(text):
    os.makedirs(LOGDIR, exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M} {text}\n")


def node(*args):
    r = subprocess.run(["node", WATCH_JS, *args], capture_output=True, cwd=ROOT, timeout=120, creationflags=NO_WINDOW)
    if r.returncode:
        raise RuntimeError(r.stderr.decode("utf-8", "replace").strip())
    return r.stdout.decode("utf-8")


def habit_steps(habits):
    out = []
    for date, m in sorted(habits.items()):
        lines = []
        for hid, op in m.items():
            if op["v"] > 0:
                lines.append(f'   - "{hid}" を did に足す（もう有れば足さない）' + ("" if op["chk"] else f'。lv の "{hid}" を {op["v"]} にする'))
            else:
                lines.append(f'   - "{hid}" を did から消す。lv に "{hid}" が有れば消す')
        out.append(f'- collection="habitlog" doc_id="{date}"：get で読む（無ければ {{"date": "{date}", "did": []}} から始める）。\n'
                   + "\n".join(lines)
                   + "\n   - ほかの項目（sleep・body・head・onset・vids・note など）は変えない。lv が空になったら lv ごと消す\n"
                   + "   - set で書く（読めたときは if_version に読んだ version を入れる）")
    return "\n".join(out)


def money_step(money, now):
    add = json.dumps(money["add"], ensure_ascii=False)
    dels = json.dumps([x["id"] for x in money["del"]], ensure_ascii=False)
    return (f'- collection="money" doc_id="spend"：get で読む。\n'
            f"   - items に次の物を足す（同じ id が既に有る物は足さない。中身は変えずにそのまま）：{add}\n"
            f"   - items から、id が次のどれかの物を消す：{dels}\n"
            f'   - budget・carBudget などほかの項目は変えない。updated を "{now:%Y-%m-%dT%H:%M:00+09:00}" にする\n'
            "   - set で書く。if_version に読んだ version を入れる")


def main():
    os.makedirs(LOGDIR, exist_ok=True)
    try:
        fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY)  # 前の回がまだ動いていたら何もしない
    except FileExistsError:
        if datetime.datetime.now().timestamp() - os.path.getmtime(LOCK) < 20 * 60:
            return 0
        os.remove(LOCK)  # 20 分より古い鍵は、落ちた回の残り
        fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    os.close(fd)
    try:
        return run()
    finally:
        os.remove(LOCK)


def run():
    try:
        ops = json.loads(node("check") or "{}")
    except Exception as e:  # 電波がないときなど。次の回にもう一度
        log(f"のぞけませんでした：{e}")
        return 1
    if not ops:
        return 0
    now = datetime.datetime.now()
    steps = [habit_steps(ops["habits"])] if ops.get("habits") else []
    if ops.get("money"):
        steps.append(money_step(ops["money"], now))
    prompt = f"""あなたは秘密基地ページの DB に、ボスがスマホで押した・書いた物を入れる係です。今は {now:%Y-%m-%d %H:%M}。

## やること（ArtifactData の get と set で、url={URL}）
{chr(10).join(steps)}

## 決まり
- 使う道具は ArtifactData だけ（読み込むために ToolSearch で "select:ArtifactData" を使ってよい）。ほかの道具は使わない
- 上に書いた変更だけをする。ほかの文書や項目にはさわらない
- if_version が合わずに断られたら、読み直してもう一度（2 回まで）
- 全部書けたら最後の行に RESULT=OK、1 つでも書けなかったら RESULT=NG とだけ書く
"""
    work = tempfile.mkdtemp(prefix="base-watch-")  # プロジェクトの CLAUDE.md を読ませない
    env = dict(os.environ, CLAUDE_CODE_ENTRYPOINT="claude-vscode")  # タスク スケジューラーから ArtifactData を使うため（boss-events と同じ）
    r = subprocess.run(
        [CLAUDE, "-p", "--model", "sonnet", "--permission-mode", "bypassPermissions", "--allowedTools", "ArtifactData,ToolSearch",
         "--disallowedTools", "Bash", "PowerShell", "Edit", "Write", "WebFetch", "WebSearch"],
        input=prompt.encode("utf-8"), capture_output=True, cwd=work, env=env, timeout=600, creationflags=NO_WINDOW,
    )
    out = r.stdout.decode("utf-8", "replace").strip()
    n_h = sum(len(m) for m in ops.get("habits", {}).values())
    n_m = len(ops.get("money", {}).get("add", [])) + len(ops.get("money", {}).get("del", []))
    if r.returncode or not out.rstrip().endswith("RESULT=OK"):
        log(f"書けませんでした（習慣 {n_h}・お金 {n_m}）exit {r.returncode}：{out[-300:]}")
        return 1
    f = os.path.join(work, "ops.json")
    with open(f, "w", encoding="utf-8") as fh:
        json.dump(ops, fh, ensure_ascii=False)
    try:
        node("ack", f)
    except Exception as e:
        log(f"PC には書けたが、Google の片づけに失敗（次の回にもう一度書く。同じ物は二重にならない）：{e}")
        return 1
    finally:
        os.remove(f)
    log(f"入れました（習慣 {n_h}・お金 {n_m}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())

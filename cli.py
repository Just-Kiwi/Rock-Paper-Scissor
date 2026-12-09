#!/usr/bin/env python3
"""Play and inspect the game from the terminal. The server must be running (python run.py).

  python cli.py new                      start a new session and print its id
  python cli.py move rock --session ID   play one round (r, p, s also work)
  python cli.py play                     interactive game: type r, p or s
  python cli.py stats                    totals for all players so far
"""
import argparse
import json
import sys
import urllib.error
import urllib.request

KEYS = {"r": "rock", "rock": "rock", "stone": "rock", "p": "paper", "paper": "paper",
        "s": "scissors", "scissors": "scissors", "scissor": "scissors"}
WHO = {"draw": "Draw", "ai": "AI wins", "human": "You win"}


def call(base, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(base + path, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        detail = error.read().decode()
        sys.exit("Server said %d: %s" % (error.code, detail))
    except urllib.error.URLError as error:
        sys.exit("Cannot reach the server at %s (%s). Is it running? Start it with: python run.py" % (base, error.reason))


def show_round(r):
    print("Round %d: you %s, AI %s -> %s" % (r["round"], r["human"], r["ai"], WHO[r["result"]]))
    print("  AI expected you to play %s (%d%%) using: %s" %
          (r["expected_human"], round(r["confidence"] * 100), r["trusted_strategy"]))
    s = r["score"]
    print("  Score: You %d | AI %d | Draws %d" % (s["human"], s["ai"], s["draw"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", default="http://127.0.0.1:8000", help="server address")
    sub = parser.add_subparsers(dest="command", required=True)

    p_new = sub.add_parser("new")
    p_new.add_argument("--ai", default="ensemble")

    p_move = sub.add_parser("move")
    p_move.add_argument("move")
    p_move.add_argument("--session", required=True)

    p_play = sub.add_parser("play")
    p_play.add_argument("--session")
    p_play.add_argument("--ai", default="ensemble")

    sub.add_parser("stats")
    args = parser.parse_args()

    if args.command == "new":
        print(json.dumps(call(args.base, "POST", "/api/sessions", {"ai_kind": args.ai}), indent=2))
    elif args.command == "move":
        move = KEYS.get(args.move.lower())
        if not move:
            sys.exit("Move must be rock, paper or scissors (or r, p, s).")
        show_round(call(args.base, "POST", "/api/sessions/%s/moves" % args.session,
                        {"move": move, "source": "terminal"}))
    elif args.command == "stats":
        print(json.dumps(call(args.base, "GET", "/api/stats"), indent=2))
    elif args.command == "play":
        session = args.session or call(args.base, "POST", "/api/sessions", {"ai_kind": args.ai})["session_id"]
        print("Session %s. Type r (rock), p (paper) or s (scissors) and press Enter. Type q to quit." % session)
        while True:
            try:
                text = input("Your move: ").strip().lower()
            except (EOFError, KeyboardInterrupt):
                print()
                break
            if text in ("q", "quit", "exit"):
                break
            move = KEYS.get(text)
            if not move:
                print("Please type r, p, s or q.")
                continue
            show_round(call(args.base, "POST", "/api/sessions/%s/moves" % session,
                            {"move": move, "source": "terminal"}))
            print()


if __name__ == "__main__":
    main()

@echo off
cd /d C:\Users\OscarNiklasson\sidgen
set CLAUDE_CODE_MAX_OUTPUT_TOKENS=64000
claude -p --dangerously-skip-permissions --output-format text "Read BRIEF.md. Implement the entire project INCREMENTALLY, writing one file or a small batch of files per turn with the Write/Edit tools. Never emit the whole app in one response; stay well under 32000 output tokens each turn. Continue until everything in BRIEF.md is done, including Verify. When completely done, write DONE as the first line of BUILD_STATUS.md." > build.log 2>&1

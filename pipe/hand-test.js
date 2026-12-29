// node pipe/hand-test.js : Huddle's general hand. Which commands run freely and which wait for a yes, and running one.
// Everything that is run here only prints, in a throwaway folder.
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const hand = require('./hand');
let n = 0; const ok = (name, pass, extra) => { n++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); assert.ok(pass, name); };
const free = (c) => hand.judge(c).free, all = (list, want) => list.filter(c => free(c) !== want);

(async () => {
  // 1. what only reads runs freely
  let wrong = all(['ls -la', 'pwd', 'cat package.json | head -5', 'git status', 'git -C /tmp/x log --oneline -5', 'git diff main...HEAD', 'git branch --show-current', 'git remote -v', 'git stash list',
    'gh pr list', 'gh pr view 12 --json state,mergedAt', 'gh pr checks 12', 'gh pr list --state open 2>/dev/null', 'gh run list --limit 5', 'gh api repos/a/b/pulls/3', 'gh search prs wave',
    'cd /tmp && ls', 'grep -rn "a|b; rm -rf x" .', "grep 'it > that' notes.txt", 'find . -name "*.js" | wc -l', 'ps aux | grep node | sort -r', 'date +%s', 'echo hi', 'git log 2>&1 | tail -3',
    "jq '{name: .name, v: $ENV.HOME}' package.json", "git log --format='%h ${x} {y}' -3", 'grep -n \\$HOME notes.txt'], true);
  ok('reading runs freely: files, git, pull requests, pipes and chains of them', wrong.length === 0, wrong);

  // 2. the four the tracker names, and their relatives, wait for a yes
  wrong = all(['gh pr merge 12 --squash', 'git push', 'git push origin main', 'git merge feature', 'rm notes.txt', 'rm -rf build', 'git branch -D old', 'git reset --hard', 'git clean -fd', 'git checkout main',
    'git commit -m x', 'git stash', 'git stash drop', 'git tag v1', 'git remote add x y', 'git config user.name x', 'gh pr close 12', 'gh pr create --fill', 'gh issue comment 3 -b hi', 'gh release create v1',
    'gh api -X DELETE repos/a/b', 'gh api --method=POST x', 'gh api repos/a/b/issues -f title=x', 'gh api -XPOST x', 'gh pr view 3 --web', 'curl https://example.com -d @file', 'mail -s hi a@b.c',
    'osascript -e \'tell application "Messages" to send "x"\'', 'npm publish', 'kill 123', 'mv a b', 'mkdir x', 'open .', 'sudo ls'], false);
  ok('deleting, sending, pushing and merging wait for a yes', wrong.length === 0, wrong);

  // 3. a read with something else tucked in is not a read
  wrong = all(['ls; rm x', 'ls && git push', 'cat a | sh', 'ls > out.txt', 'cat a >> b', 'echo hi 2>err.txt', 'ls $(rm x)', 'ls `rm x`', 'echo "$(rm x)"', 'echo "`rm x`"', 'ls & rm x', 'ls\nrm x', 'cat <(rm x)',
    '(rm x)', 'FOO=1 rm x', 'env rm x', 'xargs rm', 'find . -delete', 'find . -name x -exec rm {} ;', 'sort -o out a', 'sort -uo out a', 'sort --compress-program=sh a', 'uniq a out', 'rg --pre sh x',
    'git diff --output=x', 'git -c core.pager=sh log', 'git log # rm', "echo 'open", 'date 010100002027', 'ls \\\nrm x', '', '   '], false);
  ok('…tucked into a chain, a pipe, a file write, a command inside a command, or a flag that writes or runs', wrong.length === 0, wrong);
  // sh fills these in AFTER they were judged: each would turn into find -delete, sort -o, gh api -X … behind a harmless-looking word
  wrong = all(['find . ${X:--delete}', 'find . "${X:--delete}"', "find . $'-delete'", 'find . $"-delete"', 'find . -{delete,print}', 'find . ${X:--exec} rm {} ;', 'sort -{o,u} out a',
    'gh api ${X:--XDELETE} repos/a/b', 'gh api repos/a/b/issues ${X:--f} title=x', 'gh pr view 3 ${X:---web}', 'git diff ${X:---output=x}', 'rg ${X:---pre=sh} x', 'uniq ${X:-a${IFS}out}',
    'echo $HOME', 'ls "$HOME"', 'ls $X', 'cat {a,b}'], false);
  ok('…or behind something the shell fills in: $NAME, ${…}, $\'…\', {a,b}', wrong.length === 0 && /filled in by the shell/.test(hand.judge('find . ${X:--delete}').why), wrong);
  wrong = all(['gh api --hostname example.com x', 'gh api --hostname=example.com x', 'gh api https://example.com/x', 'rg --hostname-bin ./x --hyperlink-format y foo'], false);
  ok('gh api reads only github.com, and rg may not be handed a program to run', wrong.length === 0, wrong);
  wrong = all(['cat ~/.ssh/id_ed25519', 'cat .env', 'grep -r password .', 'cat ~/.aws/credentials', 'gh auth token', 'gh auth status -t', 'ls ~/Library/Keychains'], false);
  ok('where keys and passwords are kept is never read without a yes', wrong.length === 0, wrong);
  ok('a command it has never heard of is asked about, and it says why in plain words', /"frobnicate --all" is not known to only read/.test(hand.judge('frobnicate --all').why) && /writes to a file/.test(hand.judge('ls > x').why), hand.judge('frobnicate --all'));

  // know-how (pipe/know-how): reading a note runs freely by the rules above; nothing was added to the list for it
  const notes = path.join(__dirname, 'know-how'), names = fs.readdirSync(notes).filter(f => f.endsWith('.md'));
  wrong = all([...names.map(f => `cat ${path.join(notes, f)}`), 'cat /Users/someone/Huddle/know-how/deploy.md', "cat '/Users/some one/Huddle/know-how/my deploy.md'", 'ls /Users/someone/Huddle/know-how'], true);
  ok('reading a know-how note by its full path runs freely', names.length > 0 && wrong.length === 0, wrong);
  wrong = all(['cat $HOME/Huddle/know-how/deploy.md', 'cat "$HOME/Huddle/know-how/deploy.md"', 'echo hi > /Users/someone/Huddle/know-how/deploy.md', 'echo hi >> /Users/someone/Huddle/know-how/deploy.md', 'rm /Users/someone/Huddle/know-how/deploy.md',
    'cp a.md /Users/someone/Huddle/know-how/deploy.md', 'tee /Users/someone/Huddle/know-how/deploy.md', 'sh /Users/someone/Huddle/know-how/deploy.md', 'cat /Users/someone/Huddle/know-how/deploy.md | sh', 'cat /Users/someone/Huddle/know-how/tokens.md'], false);
  ok('…writing one, running one, or naming it through $HOME still waits for a yes', wrong.length === 0, wrong);
  const note = fs.readFileSync(path.join(notes, 'clean-up-sessions.md'), 'utf8'), read = (/^ {4}(date .*state\.json)$/m.exec(note) || [])[1], rm = (/^ {4}(claude rm .*)$/m.exec(note) || [])[1];
  ok('the note on cleaning up sessions: the read it teaches runs freely, the removal it teaches waits for a yes', !!read && free(read) && !!rm && /;/.test(rm) && !free(rm) && !free('claude rm 1a2b3c4d') && !free(`${read}; ${rm}`), { read, rm });
  ok('a note fits in one read (the hand cuts what it prints at 6000 characters)', names.every(f => fs.readFileSync(path.join(notes, f), 'utf8').length < 6000));

  // 4. running one
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-hand-test-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  let r = await hand.run('cat a.txt | wc -l', { cwd: dir });
  ok('it runs in the folder it is given and gives back what was printed', r.code === 0 && r.out === '2' && !r.timedOut, r);
  r = await hand.run('cat missing.txt', { cwd: dir });
  ok('a command that fails: its exit code and what it complained of', r.code !== 0 && /No such file/.test(r.out), r);
  r = await hand.run('sleep 5; echo late', { cwd: dir, timeout: 300 });
  ok('one that takes too long is stopped, with what it started', r.timedOut && r.code !== 0 && !/late/.test(r.out) && r.ms < 3000, r);
  r = await hand.run('read x; echo "got:$x"', { cwd: dir });
  ok('nobody can type into it: a question gets no answer', r.out === 'got:', r);
  r = await hand.run('ls', { cwd: path.join(dir, 'gone') });
  ok('a folder that is not there: an error in words, nothing thrown', r.code !== 0 && r.out.length > 0, r);
  r = await hand.run('seq 1 5000', { cwd: dir, max: 400 });
  ok('long output is cut in the middle, keeping its start and its end', r.out.length < 600 && /^1\n2\n/.test(r.out) && /5000$/.test(r.out) && /left out/.test(r.out), r.out.length);
  r = await hand.run('which gh >/dev/null 2>&1; echo $PATH', { cwd: dir });
  ok('it finds tools an app started from the Dock would not', /\/opt\/homebrew\/bin/.test(r.out), r.out);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${n} checks passed`);
})().catch(e => { console.error(e.message); process.exit(1); });

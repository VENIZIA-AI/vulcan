import { describe, expect, test } from 'bun:test';
import { WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => {
  return WriteGuard.inspectCommand({ command }).filter((hit) => {
    return hit.message.includes('alias');
  });
};

describe('an alias that can hide a command from the guards asks (#1419)', () => {
  test.each([
    "shopt -s expand_aliases\nalias v='vulcan config format'\nv",
    "alias v='vulcan config format'; v",
    'alias g=git\ng push -f origin main',
    "alias k='sudo kubectl'",
    "alias d='rm -rf'",
    'alias p="$TOOL --force"',
    "alias -g F='bun node_modules/.bin/vulcan'",
    'builtin alias q=psql',
    'shopt -s expand_aliases\nsource f\nv',
    'shopt -qs extglob expand_aliases\nv',
    "bash -c 'alias g=git; g status'",
    "alias x='gh api -X DELETE repos/o/r/git/refs/heads/main'",
    "alias x='sed -i s/a/b/ .claude/settings.json'",
    "alias x='truncate -s0 .claude/settings.json'",
    "alias x='ln -sf /etc/x .claude/settings.json'",
    "alias x='find . -delete'",
    "alias x='\\vulcan config format'",
    "alias p='git push'",
    "alias x='ls; vulcan config format'",
    "alias x='cat > .claude/settings.json'",
    "alias x='ls $(vulcan config format)'",
    "alias x='make deploy'",
    "alias ll='ls -la' g=git",
    "alias x='ls;'",
    "alias x='ls &&'",
    "alias x='ls |'",
    "alias x='ls &'",
    "alias x='ls\n'",
    "alias l='ls -la | head'",
  ])('%s asks', (command) => {
    expect(hits(command)).toHaveLength(1);
  });

  test.each([
    "alias ll='ls -la'",
    'alias',
    'alias ll',
    "alias gs='echo status'",
    'shopt -s expand_aliases; true',
    'shopt -u expand_aliases\ntrue',
    'shopt -s nullglob\nls',
    'grep -n alias src/x.ts',
    'git config alias.co checkout',
    "cat > f <<'EOF'\nalias g=git\nEOF",
    "alias grep='grep --color=auto'",
    "alias ls='\\ls -la'",
    "alias ..='cd ..'",
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});

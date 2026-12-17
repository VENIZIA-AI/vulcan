import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ProjectFileReader } from '../../common/file-reader.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

afterAll(removeProjects);

const project = (): string => {
  return createProject({
    files: { 'object.json': '{ "a": 1 }', 'list.json': '[1]', 'broken.json': '{' },
  });
};

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

afterEach(() => {
  stderr.restore();
});

describe('ProjectFileReader', () => {
  test('text is the file, and empty when there is none', () => {
    const root = project();

    expect(ProjectFileReader.text({ file: join(root, 'list.json') })).toBe('[1]');
    expect(ProjectFileReader.text({ file: join(root, 'none') })).toBe('');
  });

  test('jsonObject gives an object only, silently', () => {
    const root = project();

    const read = (name: string) => {
      return ProjectFileReader.jsonObject({ file: join(root, name) });
    };

    expect(read('object.json')).toEqual({ a: 1 });
    expect(read('list.json')).toBeUndefined();
    expect(read('broken.json')).toBeUndefined();
    expect(read('none.json')).toBeUndefined();
  });

  test('loggedJson gives what the file holds and says nothing about a missing one', () => {
    const root = project();

    const read = (name: string) => {
      return ProjectFileReader.loggedJson<unknown>({ file: join(root, name) });
    };

    expect(read('object.json')).toEqual({ a: 1 });
    expect(read('list.json')).toEqual([1]);
    expect(read('none.json')).toBeUndefined();
  });

  test('loggedJson notes a file it cannot parse, with the note after its name', () => {
    const file = join(project(), 'broken.json');

    expect(ProjectFileReader.loggedJson({ file })).toBeUndefined();
    stderr.claim({ parts: [`[ProjectFileReader.loggedJson] ${file} | `] });
    expect(ProjectFileReader.loggedJson({ file, note: 'is not valid JSON' })).toBeUndefined();
    stderr.claim({ parts: [`[ProjectFileReader.loggedJson] ${file} is not valid JSON | `] });
  });
});

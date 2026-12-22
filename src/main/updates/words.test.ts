import { expect, it } from 'vitest';
import { explain, plainNotes } from './words';

const error = (message: string, more: object = {}) => Object.assign(new Error(message), more);

it('keeps to itself that there is no version or no connection', () => {
  const missing = [
    error('404 Not Found\nmethod: GET\nHeaders: {}', { statusCode: 404, code: 'HTTP_ERROR_404' }),
    // GitHub's answer for "the newest one" while there isn't any.
    error('Unable to find latest version on GitHub (…): HttpError: 406 Not Acceptable', {
      code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND',
    }),
    error('No published versions on GitHub'),
  ];
  for (const e of missing)
    expect(explain(e)).toEqual({ why: "There's no new version to get yet.", quiet: true });
  const offline = error('Unable to find latest version: Error: net::ERR_INTERNET_DISCONNECTED', {
    code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND',
  });
  expect(explain(offline)).toEqual({ why: 'There was no internet connection.', quiet: true });
  expect(explain(error('net::ERR_NAME_NOT_RESOLVED'))).toMatchObject({
    why: expect.stringMatching(/reached/),
    quiet: true,
  });
  expect(explain(error('503 Service Unavailable', { statusCode: 503 }))).toMatchObject({ quiet: true });
});
it('says what only the person can do something about', () => {
  expect(explain(error('write failed', { code: 'ENOSPC' }))).toMatchObject({
    why: expect.stringMatching(/room/),
    quiet: false,
  });
  expect(explain(error('sha512 checksum mismatch', { code: 'ERR_CHECKSUM_MISMATCH' }))).toMatchObject({
    why: expect.stringMatching(/thrown away/),
    quiet: false,
  });
  expect(explain(error('x', { code: 'ERR_UPDATER_INVALID_SIGNATURE' })).why).toMatch(/isn't signed/);
});
it('does not mistake words the server sent for what went wrong', () => {
  const feed = error(
    'Cannot parse releases feed: 406 Not Acceptable,\nXML:\n<p>Fixes ENOSPC on full disks</p>',
  );
  expect(explain(feed)).toMatchObject({ why: expect.stringMatching(/no new version/), quiet: true });
});

it('leaves Markdown as it is and makes simple Markdown of a web page', () => {
  expect(plainNotes('## New\r\n\r\n- One\r\n- Two\r\n')).toBe('## New\n\n- One\n- Two');
  const page = `<h2>New</h2>\n<ul>\n<li>A <code>git</code> screen &amp; more</li>\n<li>Two <a href="https://x.example/">links</a></li>\n</ul>\n<p>Thanks<script>alert(1)</script>.</p>`;
  expect(plainNotes(page)).toBe('## New\n- A `git` screen & more\n- Two links\n\nThanks.');
  expect(plainNotes('')).toBeUndefined();
  expect(plainNotes([{ version: '1' }])).toBeUndefined();
  expect(plainNotes('a line\n'.repeat(5000))?.length).toBeLessThan(6100);
});

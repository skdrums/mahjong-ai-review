// AI の準備(server/epsilonSetup.ts / server/pxrSetup.ts)で使う、取得と展開。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** 取得しながら進み具合(0..1)を知らせ、SHA-256 を返す */
export async function download(url: string, file: string, onFraction: (f: number) => void = () => {}): Promise<string> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`取得できませんでした(HTTP ${res.status}): ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const hash = createHash('sha256');
  const out = createWriteStream(file);
  let got = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
    if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()));
    got += chunk.length;
    if (total) onFraction(got / total);
  }
  await new Promise<void>((done, fail) => { out.on('error', fail); out.end(() => done()); });
  return hash.digest('hex');
}

/** tar.gz も zip も tar で開く(Mac と Windows の tar は zip も読める。Windows は Git などの別の tar を拾わないよう場所を決め打つ) */
export function extract(file: string, into: string, strip: number): Promise<void> {
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  mkdirSync(into, { recursive: true });
  return new Promise((done, fail) => {
    execFile(tar, ['-xf', file, '-C', into, ...(strip ? ['--strip-components', String(strip)] : [])], (err, _out, stderr) => {
      if (err) fail(new Error(`展開できませんでした: ${stderr || err.message}`)); else done();
    });
  });
}

// Zip archives for course packages (throughline/packages.py used Python's zipfile): reading an untrusted archive's
// central directory and one entry at a time, and writing a deflated archive entry by entry. Pure node:fs and node:zlib,
// with ZIP64 where sizes or offsets need it, as zipfile does.

import { closeSync, fstatSync, openSync, readSync, writeSync } from 'node:fs';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/** A damaged or unsupported archive: zipfile's BadZipFile. */
export class ZipError extends Error {}

export interface ZipEntry {
  /** The name as the central directory records it (UTF-8 when flagged, else read as Latin-1). */
  filename: string;
  /** Uncompressed size as declared, which reading never exceeds. */
  fileSize: number;
  compressSize: number;
  method: number;
  crc: number;
  flags: number;
  offset: number;
}

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;

export class ZipReader {
  readonly entries: ZipEntry[];
  readonly size: number;
  private fd: number;

  constructor(path: string) {
    this.fd = openSync(path, 'r');
    try {
      this.size = fstatSync(this.fd).size;
      this.entries = this.readDirectory();
    } catch (error) {
      closeSync(this.fd);
      throw error;
    }
  }

  close(): void {
    closeSync(this.fd);
  }

  private bytes(position: number, length: number): Buffer {
    const buffer = Buffer.alloc(length);
    let done = 0;
    while (done < length) {
      const n = readSync(this.fd, buffer, done, length - done, position + done);
      if (n === 0) throw new ZipError('Truncated file header');
      done += n;
    }
    return buffer;
  }

  private readDirectory(): ZipEntry[] {
    const tail = Math.min(this.size, 22 + MAX16);
    if (tail < 22) throw new ZipError('File is not a zip file');
    const end = this.bytes(this.size - tail, tail);
    let at = -1;
    for (let i = end.length - 22; i >= 0; i--) {
      if (end.readUInt32LE(i) === EOCD && i + 22 + end.readUInt16LE(i + 20) <= end.length) {
        at = i;
        break;
      }
    }
    if (at < 0) throw new ZipError('File is not a zip file');
    let count = end.readUInt16LE(at + 10);
    let directorySize = end.readUInt32LE(at + 12);
    let directoryOffset = end.readUInt32LE(at + 16);
    const eocdPosition = this.size - tail + at;
    if (eocdPosition >= 20) {
      const locator = this.bytes(eocdPosition - 20, 20);
      if (locator.readUInt32LE(0) === EOCD64_LOCATOR) {
        const record = this.bytes(Number(locator.readBigUInt64LE(8)), 56);
        if (record.readUInt32LE(0) !== EOCD64) throw new ZipError('Corrupt ZIP64 end of central directory');
        count = Number(record.readBigUInt64LE(32));
        directorySize = Number(record.readBigUInt64LE(40));
        directoryOffset = Number(record.readBigUInt64LE(48));
      }
    }
    if (directoryOffset + directorySize > this.size) throw new ZipError('Bad central directory offset');
    const directory = this.bytes(directoryOffset, directorySize);
    const entries: ZipEntry[] = [];
    let p = 0;
    while (p + 46 <= directory.length) {
      if (directory.readUInt32LE(p) !== CENTRAL) throw new ZipError('Bad magic number for central directory');
      const flags = directory.readUInt16LE(p + 8);
      const method = directory.readUInt16LE(p + 10);
      const crc = directory.readUInt32LE(p + 16);
      let compressSize = directory.readUInt32LE(p + 20);
      let fileSize = directory.readUInt32LE(p + 24);
      const nameLength = directory.readUInt16LE(p + 28);
      const extraLength = directory.readUInt16LE(p + 30);
      const commentLength = directory.readUInt16LE(p + 32);
      let offset = directory.readUInt32LE(p + 42);
      if (p + 46 + nameLength + extraLength + commentLength > directory.length) throw new ZipError('Truncated central directory');
      const name = directory.subarray(p + 46, p + 46 + nameLength);
      const extra = directory.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength);
      for (let e = 0; e + 4 <= extra.length; ) {
        const id = extra.readUInt16LE(e);
        const length = extra.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          const take = () => {
            if (q + 8 > e + 4 + length) throw new ZipError('Corrupt extra field 0001');
            const value = Number(extra.readBigUInt64LE(q));
            q += 8;
            return value;
          };
          if (fileSize === MAX32) fileSize = take();
          if (compressSize === MAX32) compressSize = take();
          if (offset === MAX32) offset = take();
        }
        e += 4 + length;
      }
      let filename = (flags & 0x800 ? name.toString('utf8') : name.toString('latin1'));
      const nul = filename.indexOf('\0');
      if (nul >= 0) filename = filename.slice(0, nul); // zipfile cuts a name at a NUL
      entries.push({ filename, fileSize, compressSize, method, crc, flags, offset });
      p += 46 + nameLength + extraLength + commentLength;
    }
    if (entries.length !== count) throw new ZipError('Truncated central directory');
    return entries;
  }

  /** An entry's bytes: never more than it declares, checked against its CRC. */
  read(entry: ZipEntry): Buffer {
    if (entry.flags & 0x1) throw new ZipError(`File ${entry.filename} is encrypted`);
    const header = this.bytes(entry.offset, 30);
    if (header.readUInt32LE(0) !== LOCAL) throw new ZipError('Bad magic number for file header');
    const nameLength = header.readUInt16LE(26);
    const extraLength = header.readUInt16LE(28);
    const name = this.bytes(entry.offset + 30, nameLength);
    const localName = entry.flags & 0x800 ? name.toString('utf8') : name.toString('latin1');
    if (localName.split('\0')[0] !== entry.filename) throw new ZipError(`File name in directory ${JSON.stringify(entry.filename)} and header ${JSON.stringify(localName)} differ.`);
    const start = entry.offset + 30 + nameLength + extraLength;
    if (start + entry.compressSize > this.size) throw new ZipError('Truncated file data');
    const raw = this.bytes(start, entry.compressSize);
    let data: Buffer;
    if (entry.method === 0) data = raw.subarray(0, entry.fileSize);
    else if (entry.method === 8) {
      try {
        data = entry.fileSize === 0 ? Buffer.alloc(0) : inflateRawSync(raw, { maxOutputLength: entry.fileSize });
      } catch (error) {
        throw new ZipError(`Bad compressed data in ${entry.filename}: ${(error as Error).message}`);
      }
    } else throw new ZipError(`compression type ${entry.method} is not supported`);
    if (data.length !== entry.fileSize || (crc32(data) >>> 0) !== entry.crc >>> 0) throw new ZipError(`Bad CRC-32 for file ${JSON.stringify(entry.filename)}`);
    return data;
  }
}

/** Writes a deflated archive one entry at a time. */
export class ZipWriter {
  private fd: number;
  private position = 0;
  private central: Buffer[] = [];
  private count = 0;

  constructor(path: string) {
    this.fd = openSync(path, 'w');
  }

  private write(buffer: Buffer): void {
    let done = 0;
    while (done < buffer.length) done += writeSync(this.fd, buffer, done, buffer.length - done);
    this.position += buffer.length;
  }

  add(name: string, data: Uint8Array): void {
    const compressed = deflateRawSync(data);
    const crc = crc32(data) >>> 0;
    const nameBytes = Buffer.from(name, 'utf8');
    const utf8 = nameBytes.length !== name.length ? 0x800 : 0;
    const { time, date } = dosTime(new Date());
    const offset = this.position;
    const big = data.length >= MAX32 || compressed.length >= MAX32;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(big ? 45 : 20, 4);
    local.writeUInt16LE(utf8, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(big ? MAX32 : compressed.length, 18);
    local.writeUInt32LE(big ? MAX32 : data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const localExtra = big ? zip64Extra([data.length, compressed.length]) : Buffer.alloc(0);
    local.writeUInt16LE(localExtra.length, 28);
    this.write(Buffer.concat([local, nameBytes, localExtra]));
    this.write(Buffer.from(compressed.buffer, compressed.byteOffset, compressed.length));

    const wide = [big ? data.length : null, big ? compressed.length : null, offset >= MAX32 ? offset : null].filter((v): v is number => v !== null);
    const extra = wide.length ? zip64Extra(wide) : Buffer.alloc(0);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(CENTRAL, 0);
    entry.writeUInt16LE((3 << 8) | (wide.length ? 45 : 20), 4);
    entry.writeUInt16LE(wide.length ? 45 : 20, 6);
    entry.writeUInt16LE(utf8, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(date, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(big ? MAX32 : compressed.length, 20);
    entry.writeUInt32LE(big ? MAX32 : data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt16LE(extra.length, 30);
    entry.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    entry.writeUInt32LE(offset >= MAX32 ? MAX32 : offset, 42);
    this.central.push(Buffer.concat([entry, nameBytes, extra]));
    this.count++;
  }

  close(): void {
    try {
      const start = this.position;
      const directory = Buffer.concat(this.central);
      this.write(directory);
      const size = directory.length;
      if (this.count >= MAX16 || start >= MAX32 || size >= MAX32) {
        const at = this.position;
        const record = Buffer.alloc(56);
        record.writeUInt32LE(EOCD64, 0);
        record.writeBigUInt64LE(44n, 4);
        record.writeUInt16LE(45, 12);
        record.writeUInt16LE(45, 14);
        record.writeBigUInt64LE(BigInt(this.count), 24);
        record.writeBigUInt64LE(BigInt(this.count), 32);
        record.writeBigUInt64LE(BigInt(size), 40);
        record.writeBigUInt64LE(BigInt(start), 48);
        const locator = Buffer.alloc(20);
        locator.writeUInt32LE(EOCD64_LOCATOR, 0);
        locator.writeBigUInt64LE(BigInt(at), 8);
        locator.writeUInt32LE(1, 16);
        this.write(Buffer.concat([record, locator]));
      }
      const end = Buffer.alloc(22);
      end.writeUInt32LE(EOCD, 0);
      end.writeUInt16LE(Math.min(this.count, MAX16), 8);
      end.writeUInt16LE(Math.min(this.count, MAX16), 10);
      end.writeUInt32LE(Math.min(size, MAX32), 12);
      end.writeUInt32LE(Math.min(start, MAX32), 16);
      this.write(end);
    } finally {
      closeSync(this.fd);
    }
  }
}

function zip64Extra(values: number[]): Buffer {
  const extra = Buffer.alloc(4 + 8 * values.length);
  extra.writeUInt16LE(0x0001, 0);
  extra.writeUInt16LE(8 * values.length, 2);
  values.forEach((value, i) => extra.writeBigUInt64LE(BigInt(value), 4 + 8 * i));
  return extra;
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

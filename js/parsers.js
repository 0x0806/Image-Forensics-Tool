/* Image Forensics Tool – container / metadata parsers (DOM-free) */
(function (g) {
  'use strict';
  const FX = (g.FX = g.FX || {});

  /* ---------- EXIF tag dictionaries ---------- */
  const T_IFD0 = {
    0x0100: 'ImageWidth', 0x0101: 'ImageLength', 0x0102: 'BitsPerSample', 0x0103: 'Compression', 0x0106: 'PhotometricInterpretation',
    0x010e: 'ImageDescription', 0x010f: 'Make', 0x0110: 'Model', 0x0112: 'Orientation', 0x0115: 'SamplesPerPixel', 0x011a: 'XResolution',
    0x011b: 'YResolution', 0x011c: 'PlanarConfiguration', 0x0128: 'ResolutionUnit', 0x0131: 'Software', 0x0132: 'DateTime', 0x013b: 'Artist',
    0x013e: 'WhitePoint', 0x0211: 'YCbCrCoefficients', 0x0213: 'YCbCrPositioning', 0x02bc: 'XMP', 0x8298: 'Copyright', 0x8649: 'PhotoshopImageResources',
    0x8769: 'ExifIFDPointer', 0x8773: 'ICCProfile', 0x8825: 'GPSInfoIFDPointer', 0xc4a5: 'PrintIM', 0xa430: 'CameraOwnerName',
    0x9c9b: 'XPTitle', 0x9c9c: 'XPComment', 0x9c9d: 'XPAuthor', 0x9c9e: 'XPKeywords', 0x9c9f: 'XPSubject',
    0xc614: 'UniqueCameraModel', 0xc612: 'DNGVersion',
  };
  const T_EXIF = {
    0x829a: 'ExposureTime', 0x829d: 'FNumber', 0x8822: 'ExposureProgram', 0x8827: 'ISO', 0x8830: 'SensitivityType', 0x9000: 'ExifVersion',
    0x9003: 'DateTimeOriginal', 0x9004: 'DateTimeDigitized', 0x9010: 'OffsetTime', 0x9011: 'OffsetTimeOriginal', 0x9012: 'OffsetTimeDigitized',
    0x9101: 'ComponentsConfiguration', 0x9102: 'CompressedBitsPerPixel', 0x9201: 'ShutterSpeedValue', 0x9202: 'ApertureValue',
    0x9203: 'BrightnessValue', 0x9204: 'ExposureBiasValue', 0x9205: 'MaxApertureValue', 0x9206: 'SubjectDistance', 0x9207: 'MeteringMode',
    0x9208: 'LightSource', 0x9209: 'Flash', 0x920a: 'FocalLength', 0x927c: 'MakerNote', 0x9286: 'UserComment', 0x9290: 'SubSecTime',
    0x9291: 'SubSecTimeOriginal', 0x9292: 'SubSecTimeDigitized', 0xa000: 'FlashpixVersion', 0xa001: 'ColorSpace', 0xa002: 'PixelXDimension',
    0xa003: 'PixelYDimension', 0xa005: 'InteroperabilityIFDPointer', 0xa20e: 'FocalPlaneXResolution', 0xa20f: 'FocalPlaneYResolution',
    0xa210: 'FocalPlaneResolutionUnit', 0xa217: 'SensingMethod', 0xa300: 'FileSource', 0xa301: 'SceneType', 0xa401: 'CustomRendered',
    0xa402: 'ExposureMode', 0xa403: 'WhiteBalance', 0xa404: 'DigitalZoomRatio', 0xa405: 'FocalLengthIn35mmFilm', 0xa406: 'SceneCaptureType',
    0xa407: 'GainControl', 0xa408: 'Contrast', 0xa409: 'Saturation', 0xa40a: 'Sharpness', 0xa40c: 'SubjectDistanceRange', 0xa420: 'ImageUniqueID',
    0xa431: 'BodySerialNumber', 0xa432: 'LensSpecification', 0xa433: 'LensMake', 0xa434: 'LensModel', 0xa435: 'LensSerialNumber', 0xa500: 'Gamma',
  };
  const T_GPS = {
    0: 'GPSVersionID', 1: 'GPSLatitudeRef', 2: 'GPSLatitude', 3: 'GPSLongitudeRef', 4: 'GPSLongitude', 5: 'GPSAltitudeRef', 6: 'GPSAltitude',
    7: 'GPSTimeStamp', 8: 'GPSSatellites', 9: 'GPSStatus', 10: 'GPSMeasureMode', 11: 'GPSDOP', 12: 'GPSSpeedRef', 13: 'GPSSpeed', 14: 'GPSTrackRef',
    15: 'GPSTrack', 16: 'GPSImgDirectionRef', 17: 'GPSImgDirection', 18: 'GPSMapDatum', 29: 'GPSDateStamp', 30: 'GPSDifferential', 31: 'GPSHPositioningError',
  };
  const T_INTEROP = { 1: 'InteroperabilityIndex', 2: 'InteroperabilityVersion' };
  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

  const ENUMS = {
    Orientation: ['', 'Normal', 'Mirror horizontal', 'Rotate 180°', 'Mirror vertical', 'Mirror horiz. + rotate 270° CW', 'Rotate 90° CW', 'Mirror horiz. + rotate 90° CW', 'Rotate 270° CW'],
    ExposureProgram: ['Not defined', 'Manual', 'Program AE', 'Aperture priority', 'Shutter priority', 'Creative', 'Action', 'Portrait', 'Landscape'],
    MeteringMode: { 0: 'Unknown', 1: 'Average', 2: 'Center-weighted', 3: 'Spot', 4: 'Multi-spot', 5: 'Pattern', 6: 'Partial', 255: 'Other' },
    ColorSpace: { 1: 'sRGB', 2: 'Adobe RGB', 65535: 'Uncalibrated' },
    WhiteBalance: ['Auto', 'Manual'],
    ExposureMode: ['Auto', 'Manual', 'Auto bracket'],
    SceneCaptureType: ['Standard', 'Landscape', 'Portrait', 'Night'],
    ResolutionUnit: { 2: 'inches', 3: 'cm' },
    Compression: { 1: 'Uncompressed', 6: 'JPEG (old)', 7: 'JPEG' },
    LightSource: { 0: 'Unknown', 1: 'Daylight', 2: 'Fluorescent', 3: 'Tungsten', 4: 'Flash', 9: 'Fine weather', 10: 'Cloudy', 11: 'Shade', 255: 'Other' },
    SensingMethod: { 1: 'Not defined', 2: 'One-chip colour area', 3: 'Two-chip', 4: 'Three-chip', 5: 'Colour sequential area', 7: 'Trilinear', 8: 'Colour sequential linear' },
  };

  function fmtTag(name, v) {
    const one = Array.isArray(v) && v.length === 1 ? v[0] : v;
    if (ENUMS[name] !== undefined && typeof one === 'number') {
      const e = ENUMS[name][one];
      return e !== undefined ? `${e} (${one})` : String(one);
    }
    switch (name) {
      case 'ExposureTime': return typeof one === 'number' ? (one >= 1 ? `${one} s` : `1/${Math.round(1 / one)} s`) : String(v);
      case 'FNumber': case 'MaxApertureValue': case 'ApertureValue': return typeof one === 'number' ? `f/${name === 'FNumber' ? one.toFixed(1) : Math.pow(Math.SQRT2, one).toFixed(1)}` : String(v);
      case 'FocalLength': case 'FocalLengthIn35mmFilm': return typeof one === 'number' ? `${+one.toFixed(1)} mm` : String(v);
      case 'Flash': return typeof one === 'number' ? ((one & 1) ? 'Fired' : 'Did not fire') + ` (0x${one.toString(16)})` : String(v);
      case 'ExifVersion': case 'FlashpixVersion': case 'InteroperabilityVersion': return v instanceof Uint8Array ? FX.ascii(v, 0, v.length) : String(v);
      case 'GPSVersionID': return Array.isArray(v) ? v.join('.') : String(v);
      case 'ComponentsConfiguration': return v instanceof Uint8Array ? Array.from(v, (c) => ['-', 'Y', 'Cb', 'Cr', 'R', 'G', 'B'][c] || c).join('') : String(v);
      case 'FileSource': return v instanceof Uint8Array && v[0] === 3 ? 'Digital camera' : String(v);
      case 'SceneType': return v instanceof Uint8Array && v[0] === 1 ? 'Directly photographed' : String(v);
      case 'ISO': return String(one);
      case 'XPTitle': case 'XPComment': case 'XPAuthor': case 'XPKeywords': case 'XPSubject':
        if (v instanceof Uint8Array) { let s = ''; for (let i = 0; i + 1 < v.length; i += 2) { const c = v[i] | (v[i + 1] << 8); if (c) s += String.fromCharCode(c); } return s; }
        return String(v);
      default: break;
    }
    if (v instanceof Uint8Array) return v.length <= 16 ? Array.from(v, (b) => b.toString(16).padStart(2, '0')).join(' ') : `[${v.length} bytes]`;
    if (Array.isArray(v)) return v.length > 12 ? `[${v.length} values]` : v.map((x) => (typeof x === 'number' && !Number.isInteger(x) ? +x.toFixed(5) : x)).join(', ');
    if (typeof v === 'number' && !Number.isInteger(v)) return String(+v.toFixed(6));
    return String(v);
  }

  /* ---------- TIFF / EXIF ---------- */
  /** Parse a TIFF structure that starts at `base` inside `u8`. */
  function parseTIFF(u8, base, limit) {
    const end = limit === undefined ? u8.length : Math.min(u8.length, limit);
    if (base + 8 > end) return null;
    const bo = String.fromCharCode(u8[base], u8[base + 1]);
    if (bo !== 'II' && bo !== 'MM') return null;
    const le = bo === 'II';
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const mg = dv.getUint16(base + 2, le);
    if (mg !== 42 && mg !== 0x4f52 && mg !== 0x5352 && mg !== 0x55) return null;
    const out = { byteOrder: le ? 'Little-endian (Intel)' : 'Big-endian (Motorola)', sections: {}, flat: {}, gps: null, thumbnail: null, makerNote: null, tagCount: 0, warnings: [] };
    const seen = new Set();

    function readValue(type, count, valOff) {
      const sz = TYPE_SIZE[type];
      if (!sz) return null;
      const total = sz * count;
      let p = valOff;
      if (total > 4) {
        p = base + dv.getUint32(valOff, le);
        if (p < 0 || p + total > end) return null;
      }
      switch (type) {
        case 2: { let s = ''; for (let i = 0; i < count; i++) { const c = u8[p + i]; if (c === 0) break; s += String.fromCharCode(c); } return s.trim(); }
        case 1: case 7: { const a = u8.slice(p, p + count); return type === 1 && count <= 8 ? Array.from(a) : a; }
        case 6: { const a = []; for (let i = 0; i < count; i++) a.push(dv.getInt8(p + i)); return a; }
        case 3: { const a = []; for (let i = 0; i < count; i++) a.push(dv.getUint16(p + i * 2, le)); return a; }
        case 8: { const a = []; for (let i = 0; i < count; i++) a.push(dv.getInt16(p + i * 2, le)); return a; }
        case 4: { const a = []; for (let i = 0; i < count; i++) a.push(dv.getUint32(p + i * 4, le)); return a; }
        case 9: { const a = []; for (let i = 0; i < count; i++) a.push(dv.getInt32(p + i * 4, le)); return a; }
        case 5: { const a = []; for (let i = 0; i < count; i++) { const n = dv.getUint32(p + i * 8, le), d = dv.getUint32(p + i * 8 + 4, le); a.push(d ? n / d : 0); } return a; }
        case 10: { const a = []; for (let i = 0; i < count; i++) { const n = dv.getInt32(p + i * 8, le), d = dv.getInt32(p + i * 8 + 4, le); a.push(d ? n / d : 0); } return a; }
        case 11: { const a = []; for (let i = 0; i < count; i++) a.push(dv.getFloat32(p + i * 4, le)); return a; }
        case 12: { const a = []; for (let i = 0; i < count; i++) a.push(dv.getFloat64(p + i * 8, le)); return a; }
        default: return null;
      }
    }

    function readIFD(rel, dict, section) {
      const off = base + rel;
      if (seen.has(off) || off + 2 > end) return null;
      seen.add(off);
      const n = dv.getUint16(off, le);
      if (n > 2000 || off + 2 + n * 12 > end) { out.warnings.push(`Malformed ${section} directory (${n} entries)`); return null; }
      const list = [], ptrs = {};
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12;
        const tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), count = dv.getUint32(e + 4, le);
        if (count > 1e7) continue;
        let val = null;
        try { val = readValue(type, count, e + 8); } catch (_) { val = null; }
        if (val === null) continue;
        const name = dict[tag] || 'Tag 0x' + tag.toString(16).toUpperCase().padStart(4, '0');
        if (Array.isArray(val) && val.length === 1 && type !== 2) val = val[0];
        ptrs[tag] = val;
        if (tag === 0x8769 || tag === 0x8825 || tag === 0xa005) continue;
        if (name === 'MakerNote') out.makerNote = { size: count };
        let disp = name === 'UserComment' && val instanceof Uint8Array ? decodeUserComment(val) : fmtTag(name, val);
        if (name === 'MakerNote') disp = `[${count} bytes, vendor-specific – not decoded]`;
        list.push({ tag, name, value: val, display: disp, type });
        out.tagCount++;
      }
      out.sections[section] = (out.sections[section] || []).concat(list);
      if (section !== 'IFD1') for (const it of list) out.flat[it.name] = it.display;
      return { ptrs, next: off + 2 + n * 12 + 4 <= end ? dv.getUint32(off + 2 + n * 12, le) : 0 };
    }

    const first = readIFD(dv.getUint32(base + 4, le), T_IFD0, 'IFD0');
    if (!first) return out;
    if (first.ptrs[0x8769] !== undefined) {
      const ex = readIFD(first.ptrs[0x8769], T_EXIF, 'Exif');
      if (ex && ex.ptrs[0xa005] !== undefined) readIFD(ex.ptrs[0xa005], T_INTEROP, 'Interop');
    }
    if (first.ptrs[0x8825] !== undefined) {
      const gp = readIFD(first.ptrs[0x8825], T_GPS, 'GPS');
      if (gp) out.gps = gpsFrom(out.sections.GPS || []);
    }
    if (first.next) {
      const i1 = readIFD(first.next, T_IFD0, 'IFD1');
      if (i1 && i1.ptrs[0x0201] !== undefined && i1.ptrs[0x0202] !== undefined) {
        const to = base + i1.ptrs[0x0201], tl = i1.ptrs[0x0202];
        if (to + tl <= end && u8[to] === 0xff && u8[to + 1] === 0xd8) out.thumbnail = { offset: to, length: tl };
      }
    }
    return out;
  }

  function decodeUserComment(v) {
    const head = FX.ascii(v, 0, 8);
    const body = v.slice(8);
    if (head.startsWith('UNICODE')) { let s = ''; for (let i = 0; i + 1 < body.length; i += 2) { const c = (body[i] << 8) | body[i + 1]; if (c) s += String.fromCharCode(c); } return s; }
    let s = '';
    for (let i = 0; i < body.length; i++) if (body[i]) s += String.fromCharCode(body[i]);
    return s.trim() || '[empty]';
  }

  function gpsFrom(list) {
    const m = {};
    for (const it of list) m[it.name] = it.value;
    const conv = (v, ref) => {
      if (!Array.isArray(v) || v.length < 3) return null;
      let d = v[0] + v[1] / 60 + v[2] / 3600;
      if (ref === 'S' || ref === 'W') d = -d;
      return d;
    };
    const lat = conv(m.GPSLatitude, m.GPSLatitudeRef), lon = conv(m.GPSLongitude, m.GPSLongitudeRef);
    if (lat === null || lon === null || !isFinite(lat) || !isFinite(lon)) return null;
    const res = { lat, lon };
    if (typeof m.GPSAltitude === 'number') res.alt = m.GPSAltitude * (m.GPSAltitudeRef === 1 || (Array.isArray(m.GPSAltitudeRef) && m.GPSAltitudeRef[0] === 1) ? -1 : 1);
    if (Array.isArray(m.GPSTimeStamp) && m.GPSTimeStamp.length >= 3) res.time = m.GPSTimeStamp.map((x) => Math.round(x));
    if (typeof m.GPSDateStamp === 'string') res.date = m.GPSDateStamp;
    if (typeof m.GPSImgDirection === 'number') res.direction = m.GPSImgDirection;
    return res;
  }

  /* ---------- JPEG ---------- */
  function parseJPEG(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const r = { segments: [], qt: {}, sof: null, scans: 0, dht: 0, restart: 0, progressive: false, comments: [], jfif: null, adobe: null, exif: null, xmp: null, xmpExtended: false,
      icc: null, photoshop: false, mpf: false, jumbf: false, eoi: null, trailing: null, warnings: [], appMarkers: [], metaRanges: [] };
    let iccParts = [];
    let p = 2;
    while (p < u8.length) {
      if (u8[p] !== 0xff) { r.warnings.push(`Unexpected byte 0x${u8[p].toString(16)} at offset ${p} between segments`); p++; continue; }
      while (p < u8.length && u8[p] === 0xff) p++;
      const m = u8[p++];
      if (m === 0xd9) { r.eoi = p; break; }
      if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue;
      if (p + 2 > u8.length) { r.warnings.push('File truncated inside a segment header'); break; }
      const len = dv.getUint16(p), s = p + 2, e = p + len;
      if (len < 2 || e > u8.length) { r.warnings.push(`Segment 0xFF${m.toString(16).toUpperCase()} at ${p - 2} extends past end of file (truncated?)`); break; }
      r.segments.push({ marker: m, offset: p - 2, length: len });
      if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) r.metaRanges.push([s, e]);
      if (m === 0xdb) {
        let q = s;
        while (q < e) {
          const pq = u8[q] >> 4, tq = u8[q] & 15; q++;
          const t = [];
          for (let i = 0; i < 64 && q < e; i++) { t.push(pq ? dv.getUint16(q) : u8[q]); q += pq ? 2 : 1; }
          if (t.length === 64) r.qt[tq] = t;
        }
      } else if (m === 0xc4) r.dht++;
      else if (m === 0xdd) r.restart = dv.getUint16(s);
      else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        const comps = [];
        const nc = u8[s + 5];
        for (let i = 0; i < nc; i++) comps.push({ id: u8[s + 6 + i * 3], h: u8[s + 7 + i * 3] >> 4, v: u8[s + 7 + i * 3] & 15, tq: u8[s + 8 + i * 3] });
        r.sof = { marker: m, precision: u8[s], height: dv.getUint16(s + 1), width: dv.getUint16(s + 3), comps };
        r.progressive = m === 0xc2 || m === 0xc6 || m === 0xca || m === 0xce;
        if (comps.length >= 3) {
          const y = comps[0], c = comps[1];
          const hr = y.h / c.h, vr = y.v / c.v;
          r.sof.subsampling = hr === 1 && vr === 1 ? '4:4:4' : hr === 2 && vr === 1 ? '4:2:2' : hr === 2 && vr === 2 ? '4:2:0' : hr === 4 && vr === 1 ? '4:1:1' : hr === 1 && vr === 2 ? '4:4:0' : `${y.h}x${y.v}/${c.h}x${c.v}`;
        } else r.sof.subsampling = comps.length === 1 ? 'grayscale' : 'n/a';
      } else if (m >= 0xe0 && m <= 0xef) {
        r.appMarkers.push('APP' + (m - 0xe0));
        const id = FX.ascii(u8, s, 32);
        if (m === 0xe0 && id.startsWith('JFIF\0')) r.jfif = { version: `${u8[s + 5]}.${String(u8[s + 6]).padStart(2, '0')}`, units: u8[s + 7], xd: dv.getUint16(s + 8), yd: dv.getUint16(s + 10) };
        else if (m === 0xe1 && id.startsWith('Exif\0')) { if (!r.exif) r.exif = parseTIFF(u8, s + 6, e); }
        else if (m === 0xe1 && id.startsWith('http://ns.adobe.com/xap/1.0/\0')) r.xmp = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(s + 29, e));
        else if (m === 0xe1 && id.startsWith('http://ns.adobe.com/xmp/extension/')) r.xmpExtended = true;
        else if (m === 0xe2 && id.startsWith('ICC_PROFILE\0')) iccParts.push({ seq: u8[s + 12], data: u8.subarray(s + 14, e) });
        else if (m === 0xe2 && id.startsWith('MPF\0')) r.mpf = true;
        else if (m === 0xed && id.startsWith('Photoshop 3.0')) r.photoshop = true;
        else if (m === 0xee && id.startsWith('Adobe')) r.adobe = { version: dv.getUint16(s + 5), transform: u8[s + 11] };
        else if (m === 0xeb) r.jumbf = true;
      } else if (m === 0xfe) {
        r.comments.push(new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(s, e)).replace(/\0+$/, ''));
      } else if (m === 0xda) {
        r.scans++;
        p = e;
        while (p < u8.length - 1) {
          if (u8[p] === 0xff && u8[p + 1] !== 0 && u8[p + 1] !== 0xff && !(u8[p + 1] >= 0xd0 && u8[p + 1] <= 0xd7)) break;
          p++;
        }
        continue;
      }
      p = e;
    }
    if (iccParts.length) {
      iccParts.sort((a, b) => a.seq - b.seq);
      let tot = 0; iccParts.forEach((x) => (tot += x.data.length));
      const buf = new Uint8Array(tot); let o = 0;
      iccParts.forEach((x) => { buf.set(x.data, o); o += x.data.length; });
      r.icc = parseICC(buf);
    }
    if (r.eoi === null) r.warnings.push('No End-Of-Image marker (file truncated or damaged)');
    else if (r.eoi < u8.length) r.trailing = { offset: r.eoi, length: u8.length - r.eoi };
    return r;
  }

  function parseICC(b) {
    if (b.length < 132) return { size: b.length };
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const res = { size: dv.getUint32(0), cmm: FX.ascii(b, 4, 4).trim(), version: `${b[8]}.${b[9] >> 4}`, class: FX.ascii(b, 12, 4), colorSpace: FX.ascii(b, 16, 4), pcs: FX.ascii(b, 20, 4), platform: FX.ascii(b, 40, 4), manufacturer: FX.ascii(b, 48, 4).trim(), description: '' };
    const n = dv.getUint32(128);
    for (let i = 0; i < n && i < 100; i++) {
      const e = 132 + i * 12;
      if (e + 12 > b.length) break;
      if (FX.ascii(b, e, 4) === 'desc') {
        const off = dv.getUint32(e + 4);
        if (off + 12 <= b.length) {
          const typ = FX.ascii(b, off, 4);
          if (typ === 'desc') { const l = dv.getUint32(off + 8); res.description = FX.ascii(b, off + 12, Math.max(0, l - 1)); }
          else if (typ === 'mluc' && off + 28 <= b.length) { const l = dv.getUint32(off + 20), o2 = dv.getUint32(off + 24); let s = ''; for (let k = 0; k + 1 < l && off + o2 + k + 1 < b.length; k += 2) s += String.fromCharCode(dv.getUint16(off + o2 + k)); res.description = s; }
        }
      }
    }
    return res;
  }

  /* ---------- PNG ---------- */
  async function inflate(u8) {
    if (typeof DecompressionStream === 'undefined') return null;
    try {
      const ds = new DecompressionStream('deflate');
      const w = ds.writable.getWriter();
      w.write(u8); w.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    } catch (_) { return null; }
  }
  async function parsePNG(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const r = { chunks: [], ihdr: null, text: [], time: null, phys: null, exif: null, icc: null, animated: false, idat: 0, idatBytes: 0, crcErrors: [], trailing: null, warnings: [], iend: null, srgb: false, gamma: null, metaRanges: [] };
    let p = 8, sawIDAT = false, idatEnded = false;
    const td = new TextDecoder('utf-8', { fatal: false });
    while (p + 12 <= u8.length) {
      const len = dv.getUint32(p), type = FX.ascii(u8, p + 4, 4), d = p + 8;
      if (d + len + 4 > u8.length) { r.warnings.push(`Chunk ${type} at ${p} extends past end of file (truncated)`); break; }
      const crcStored = dv.getUint32(d + len), crcCalc = FX.crc32(u8, p + 4, d + len);
      const ok = crcStored === crcCalc;
      r.chunks.push({ type, length: len, offset: p, crcOk: ok });
      if (type !== 'IDAT' && type !== 'fdAT') r.metaRanges.push([d, d + len]);
      if (!ok) r.crcErrors.push(type + ' @' + p);
      if (type === 'IHDR') r.ihdr = { width: dv.getUint32(d), height: dv.getUint32(d + 4), depth: u8[d + 8], colorType: u8[d + 9], interlace: u8[d + 12] };
      else if (type === 'IDAT') { r.idat++; r.idatBytes += len; if (idatEnded) r.warnings.push('Non-contiguous IDAT chunks (data chunks separated by other chunks)'); sawIDAT = true; }
      else { if (sawIDAT && type !== 'IEND') idatEnded = true; }
      if (type === 'tEXt') { let z = d; while (z < d + len && u8[z]) z++; r.text.push({ keyword: FX.ascii(u8, d, z - d), text: FX.ascii(u8, z + 1, d + len - z - 1) }); }
      else if (type === 'iTXt') {
        let z = d; while (z < d + len && u8[z]) z++;
        const kw = FX.ascii(u8, d, z - d), comp = u8[z + 1];
        let q = z + 3; while (q < d + len && u8[q]) q++; q++; while (q < d + len && u8[q]) q++; q++;
        let txt;
        if (comp) { const inf = await inflate(u8.subarray(q, d + len)); txt = inf ? td.decode(inf) : '[compressed]'; } else txt = td.decode(u8.subarray(q, d + len));
        r.text.push({ keyword: kw, text: txt });
      } else if (type === 'zTXt') {
        let z = d; while (z < d + len && u8[z]) z++;
        const inf = await inflate(u8.subarray(z + 2, d + len));
        r.text.push({ keyword: FX.ascii(u8, d, z - d), text: inf ? td.decode(inf) : '[compressed]' });
      } else if (type === 'eXIf') r.exif = parseTIFF(u8, d, d + len);
      else if (type === 'tIME') r.time = `${dv.getUint16(d)}-${String(u8[d + 2]).padStart(2, '0')}-${String(u8[d + 3]).padStart(2, '0')} ${String(u8[d + 4]).padStart(2, '0')}:${String(u8[d + 5]).padStart(2, '0')}:${String(u8[d + 6]).padStart(2, '0')}`;
      else if (type === 'pHYs') r.phys = { x: dv.getUint32(d), y: dv.getUint32(d + 4), unit: u8[d + 8] };
      else if (type === 'acTL') r.animated = true;
      else if (type === 'sRGB') r.srgb = true;
      else if (type === 'gAMA') r.gamma = dv.getUint32(d) / 100000;
      else if (type === 'iCCP') { let z = d; while (z < d + len && u8[z]) z++; r.icc = { name: FX.ascii(u8, d, z - d) }; }
      p += 12 + len;
      if (type === 'IEND') { r.iend = p; break; }
    }
    if (r.iend === null) r.warnings.push('No IEND chunk (file truncated)');
    else if (r.iend < u8.length) r.trailing = { offset: r.iend, length: u8.length - r.iend };
    return r;
  }

  /* ---------- GIF / WebP / BMP ---------- */
  function parseGIF(u8) {
    const r = { version: FX.ascii(u8, 0, 6), width: u8[6] | (u8[7] << 8), height: u8[8] | (u8[9] << 8), frames: 0, comments: [], apps: [], trailing: null, warnings: [] };
    let p = 13;
    if (u8[10] & 0x80) p += 3 * (1 << ((u8[10] & 7) + 1));
    const skipSub = () => { while (p < u8.length && u8[p]) p += u8[p] + 1; p++; };
    let ended = false;
    while (p < u8.length) {
      const b = u8[p++];
      if (b === 0x3b) { ended = true; break; }
      if (b === 0x21) {
        const lab = u8[p++];
        if (lab === 0xfe) { let s = ''; while (p < u8.length && u8[p]) { s += FX.ascii(u8, p + 1, u8[p]); p += u8[p] + 1; } p++; r.comments.push(s); }
        else if (lab === 0xff) { r.apps.push(FX.ascii(u8, p + 1, 11)); skipSub(); }
        else skipSub();
      } else if (b === 0x2c) {
        r.frames++;
        const packed = u8[p + 8]; p += 9;
        if (packed & 0x80) p += 3 * (1 << ((packed & 7) + 1));
        p++; skipSub();
      } else { r.warnings.push('Unexpected block 0x' + b.toString(16) + ' at ' + (p - 1)); break; }
    }
    if (!ended) r.warnings.push('No GIF trailer (truncated?)');
    else if (p < u8.length) r.trailing = { offset: p, length: u8.length - p };
    return r;
  }
  function parseWebP(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const r = { chunks: [], exif: null, xmp: null, animated: false, lossless: false, trailing: null, warnings: [], width: 0, height: 0, hasAlpha: false, metaRanges: [] };
    const riffSize = dv.getUint32(4, true) + 8;
    let p = 12;
    while (p + 8 <= u8.length && p < riffSize) {
      const cc = FX.ascii(u8, p, 4), sz = dv.getUint32(p + 4, true), d = p + 8;
      r.chunks.push({ type: cc, length: sz, offset: p });
      if (cc !== 'VP8 ' && cc !== 'VP8L' && cc !== 'ANMF' && cc !== 'ALPH') r.metaRanges.push([d, Math.min(u8.length, d + sz)]);
      if (cc === 'VP8X') { const f = u8[d]; r.animated = !!(f & 2); r.hasAlpha = !!(f & 16); r.width = 1 + (u8[d + 4] | (u8[d + 5] << 8) | (u8[d + 6] << 16)); r.height = 1 + (u8[d + 7] | (u8[d + 8] << 8) | (u8[d + 9] << 16)); }
      else if (cc === 'VP8L') r.lossless = true;
      else if (cc === 'EXIF') { let o = d; if (FX.ascii(u8, d, 6) === 'Exif\0\0') o += 6; r.exif = parseTIFF(u8, o, d + sz); }
      else if (cc === 'XMP ') r.xmp = new TextDecoder().decode(u8.subarray(d, d + sz));
      p = d + sz + (sz & 1);
    }
    if (riffSize < u8.length) r.trailing = { offset: riffSize, length: u8.length - riffSize };
    if (riffSize > u8.length) r.warnings.push('RIFF size exceeds file length (truncated)');
    return r;
  }

  /* ---------- PSD image resources ---------- */
  function parsePSD(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const r = { version: dv.getUint16(4), channels: dv.getUint16(12), height: dv.getUint32(14), width: dv.getUint32(18), depth: dv.getUint16(22), mode: dv.getUint16(24), resources: [], exif: null, xmp: null, icc: null, thumbnail: null, layers: null, warnings: [], metaRanges: [] };
    let p = 26 + 4 + dv.getUint32(26);
    if (p + 4 > u8.length) { r.warnings.push('PSD truncated before image resources'); return r; }
    const resEnd = p + 4 + dv.getUint32(p); p += 4;
    r.metaRanges.push([p, Math.min(resEnd, u8.length)]);
    for (let guard = 0; guard < 2000 && p + 12 <= resEnd && p + 12 <= u8.length; guard++) {
      if (FX.ascii(u8, p, 4) !== '8BIM') break;
      const id = dv.getUint16(p + 4), nl = u8[p + 6], nameLen = (nl + 2) & ~1;
      const sizeOff = p + 6 + nameLen, size = dv.getUint32(sizeOff), d = sizeOff + 4;
      if (d + size > u8.length) { r.warnings.push('PSD image resource extends past end of file'); break; }
      r.resources.push(id);
      if (id === 1058) r.exif = parseTIFF(u8, d, d + size);
      else if (id === 1060) r.xmp = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(d, d + size));
      else if (id === 1039) r.icc = parseICC(u8.subarray(d, d + size));
      else if ((id === 1036 || id === 1033) && size > 28) r.thumbnail = { offset: d + 28, length: size - 28 };
      p = d + size + (size & 1);
    }
    if (resEnd + 8 <= u8.length) { const big = r.version === 2; const lm = big ? 0 : dv.getUint32(resEnd); if (!big && lm >= 8 && resEnd + 12 <= u8.length) { const n = dv.getInt16(resEnd + 8); r.layers = Math.abs(n); } }
    return r;
  }
  /* ---------- SVG (text) ---------- */
  function parseSVG(u8) {
    const t = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(0, Math.min(u8.length, 8e6)));
    const r = { text: t, script: /<script[\s>]/i.test(t), handlers: (t.match(/\son[a-z]+\s*=/gi) || []).length, external: (t.match(/(?:xlink:)?href\s*=\s*["'](?:https?:|\/\/|data:text\/html|javascript:)/gi) || []).length,
      foreign: /<foreignObject/i.test(t), embeddedImages: (t.match(/href\s*=\s*["']data:image\//gi) || []).length, width: null, height: null, viewBox: null };
    const m = /<svg[^>]*>/i.exec(t);
    if (m) { const a = m[0]; const W = /\swidth\s*=\s*["']?([\d.]+)/.exec(a), H = /\sheight\s*=\s*["']?([\d.]+)/.exec(a), V = /viewBox\s*=\s*["']([^"']+)/.exec(a); r.width = W ? +W[1] : null; r.height = H ? +H[1] : null; r.viewBox = V ? V[1] : null; }
    const x = /<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/.exec(t) || /<metadata[\s\S]*?<\/metadata>/i.exec(t);
    r.metadata = x ? x[0].slice(0, 20000) : null;
    return r;
  }
  /* ---------- magic / type sniffing ---------- */
  const RAW_EXT = { cr2: 'Canon CR2', crw: 'Canon CRW', nef: 'Nikon NEF', nrw: 'Nikon NRW', arw: 'Sony ARW', srf: 'Sony SRF', sr2: 'Sony SR2', dng: 'Adobe DNG', pef: 'Pentax PEF', srw: 'Samsung SRW',
    erf: 'Epson ERF', '3fr': 'Hasselblad 3FR', fff: 'Hasselblad FFF', kdc: 'Kodak KDC', dcr: 'Kodak DCR', mos: 'Leaf MOS', iiq: 'Phase One IIQ', rwl: 'Leica RWL', mef: 'Mamiya MEF', raw: 'RAW' };
  /** Identify the real container format from magic bytes (extension only breaks ties for signature-less formats). */
  function sniff(u8, name) {
    const a = FX.ascii(u8, 0, 16), ext = ((name || '').split('.').pop() || '').toLowerCase();
    if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'JPEG';
    if (u8[0] === 0x89 && a.slice(1, 4) === 'PNG') return 'PNG';
    if (a.startsWith('GIF87a') || a.startsWith('GIF89a')) return 'GIF';
    if (a.startsWith('RIFF') && a.slice(8, 12) === 'WEBP') return 'WEBP';
    if (a.startsWith('BM') && u8.length > 26) return 'BMP';
    if (a.startsWith('IIRO') || a.startsWith('IIRS') || a.startsWith('MMOR')) return 'ORF';
    if (a.startsWith('IIU\0')) return 'RW2';
    if ((a.startsWith('II') && u8[2] === 42 && u8[3] === 0) || (a.startsWith('MM') && u8[2] === 0 && u8[3] === 42)) return 'TIFF';
    if ((a.startsWith('II') && u8[2] === 43) || (a.startsWith('MM') && u8[3] === 43)) return 'TIFF';
    if (a.startsWith('FUJIFILMCCD-RAW')) return 'RAF';
    if (a.slice(4, 8) === 'ftyp') {
      const brands = FX.ascii(u8, 8, Math.min(64, Math.max(0, (u8[0] << 24 | u8[1] << 16 | u8[2] << 8 | u8[3]) - 8)));
      if (/^crx /.test(brands)) return 'CR3';
      if (/avif|avis/.test(brands)) return 'AVIF';
      if (/hei[cmsx]|hev[cmsx]|mif1|msf1|heif/.test(brands)) return 'HEIC';
      if (/jxl /.test(brands)) return 'JXL';
      return 'ISOBMFF';
    }
    if (u8[0] === 0xff && u8[1] === 0x0a) return 'JXL';
    if (a.startsWith('\0\0\0\x0cJXL \r\n\x87\n')) return 'JXL';
    if (a.startsWith('\0\0\0\x0cjP  \r\n\x87\n') || (u8[0] === 0xff && u8[1] === 0x4f && u8[2] === 0xff && u8[3] === 0x51)) return 'JP2';
    if (a.startsWith('8BPS')) return 'PSD';
    if (a.startsWith('qoif')) return 'QOI';
    if (a.startsWith('DDS ')) return 'DDS';
    if (a.startsWith('#?RADIANCE') || a.startsWith('#?RGBE')) return 'HDR';
    if (u8[0] === 0x76 && u8[1] === 0x2f && u8[2] === 0x31 && u8[3] === 0x01) return 'EXR';
    if (/^P[1-7]\s/.test(a) || /^P[Ff]\s/.test(a)) return 'PNM';
    if (u8[0] === 0 && u8[1] === 0 && (u8[2] === 1 || u8[2] === 2) && u8[3] === 0 && u8[4] + u8[5] > 0 && u8.length > 22) { const n = u8[4] | (u8[5] << 8); if (n < 256 && 6 + n * 16 <= u8.length) return u8[2] === 1 ? 'ICO' : 'CUR'; }
    if (a.startsWith('FOVb')) return 'X3F';
    if (a.startsWith('\0MRM')) return 'MRW';
    if (u8[0] === 10 && u8[1] <= 5 && u8[2] <= 1 && [1, 2, 4, 8].includes(u8[3]) && (ext === 'pcx' || ext === 'pcc' || ext === 'dcx' || u8[2] === 1)) return 'PCX';
    // text-based: SVG
    const head = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(0, Math.min(u8.length, 4096))).replace(/^\uFEFF/, '').trimStart();
    if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head) || (/^<\?xml/.test(head) && /<svg[\s>]/i.test(head))) return 'SVG';
    // TGA has no signature: v2 footer, or extension plus a plausible header
    if (u8.length > 44 && FX.ascii(u8, u8.length - 18, 16) === 'TRUEVISION-XFILE') return 'TGA';
    if (/^(tga|icb|vda|vst|tpic)$/.test(ext) && [1, 2, 3, 9, 10, 11].includes(u8[2]) && [8, 15, 16, 24, 32].includes(u8[16])) return 'TGA';
    if (a.startsWith('<?xml') || a.startsWith('<svg')) return 'SVG';
    return 'UNKNOWN';
  }
  function sniffBlob(u8, off) {
    const a = FX.ascii(u8, off, 8);
    if (u8[off] === 0xff && u8[off + 1] === 0xd8) return 'JPEG image';
    if (u8[off] === 0x89 && a.slice(1, 4) === 'PNG') return 'PNG image';
    if (a.startsWith('GIF8')) return 'GIF image';
    if (a.startsWith('PK\x03\x04')) return 'ZIP archive';
    if (a.startsWith('Rar!')) return 'RAR archive';
    if (a.startsWith('7z\xBC\xAF')) return '7-Zip archive';
    if (a.startsWith('%PDF')) return 'PDF document';
    if (u8[off] === 0x1f && u8[off + 1] === 0x8b) return 'GZIP data';
    if (FX.ascii(u8, off + 4, 4) === 'ftyp') return 'MP4/MOV video';
    if (a.startsWith('8BPS')) return 'PSD image';
    if (a.startsWith('RIFF')) return 'RIFF data (WebP/AVI/WAV)';
    if (a.startsWith('MZ')) return 'Windows executable';
    if (a.startsWith('\x7fELF')) return 'ELF executable';
    let printable = 0; const n = Math.min(64, u8.length - off);
    for (let i = 0; i < n; i++) { const c = u8[off + i]; if ((c >= 32 && c < 127) || c === 10 || c === 13 || c === 9) printable++; }
    return n && printable / n > 0.9 ? 'Plain text' : 'Unknown binary data';
  }

  /* ---------- content indicator scan ---------- */
  const INDICATORS = [
    ['edit', 'Adobe Photoshop', /Adobe Photoshop|Photoshop (?:CC|CS\d|\d)/i], ['edit', 'Adobe Lightroom', /Lightroom/i], ['edit', 'GIMP', /\bGIMP\b/],
    ['edit', 'Paint.NET', /paint\.net/i], ['edit', 'Affinity Photo', /Affinity (?:Photo|Designer)/i], ['edit', 'Pixelmator', /Pixelmator/i], ['edit', 'Snapseed', /Snapseed/i],
    ['edit', 'PicsArt', /picsart/i], ['edit', 'Canva', /\bCanva\b/], ['edit', 'Capture One', /Capture One/i], ['edit', 'darktable', /darktable/i],
    ['edit', 'FaceApp / Facetune', /FaceApp|Facetune/i], ['edit', 'ImageMagick', /ImageMagick/i], ['edit', 'Adobe Fireworks', /Adobe Fireworks/i], ['edit', 'Krita', /\bKrita\b/],
    ['edit', 'Inkscape', /Inkscape/i], ['edit', 'FFmpeg (Lavf)', /Lavf\d/], ['edit', 'Adobe XMP edit history', /stEvt:action|xmpMM:History/i],
    ['ai', 'Stable Diffusion parameters', /Steps: \d+, Sampler:|Negative prompt:/i], ['ai', 'Stable Diffusion', /Stable[ -]?Diffusion|\bSDXL\b/i], ['ai', 'ComfyUI workflow', /ComfyUI|"class_type"\s*:/],
    ['ai', 'Midjourney', /Midjourney/i], ['ai', 'DALL·E / OpenAI', /DALL[·.\- ]?E\b|\bOpenAI\b|ChatGPT/], ['ai', 'Adobe Firefly', /Adobe Firefly|Firefly (?:Image|\d)/i], ['ai', 'NovelAI', /NovelAI/i],
    ['ai', 'IPTC "AI generated" source type', /trainedAlgorithmicMedia|compositeSynthetic|algorithmicMedia|compositeWithTrainedAlgorithmicMedia/],
    ['ai', 'Leonardo.Ai / DreamStudio', /Leonardo\.Ai|DreamStudio/i], ['ai', 'Google Imagen / Gemini', /Google Imagen|\bImagen [1-9]\b|Made with Google AI|SynthID|Gemini (?:Image|\d)/],
    ['ai', 'Flux / Ideogram / Runway', /\bFLUX\.1\b|Ideogram|RunwayML|Runway Gen/i],
    ['provenance', 'C2PA / Content Credentials manifest', /c2pa|Content Credentials|contentauth/i],
  ];
  /** Scan only metadata (segments, chunks, comments, XMP) – never pixel data, where any short pattern occurs by chance. */
  function scanIndicators(u8, ranges, extra) {
    let s = '';
    const dec = new TextDecoder('latin1');
    if (ranges) for (const [a, b] of ranges) { s += dec.decode(u8.subarray(a, Math.min(b, a + 4e6))) + '\n'; if (s.length > 2e7) break; }
    else s = dec.decode(u8.subarray(0, Math.min(u8.length, 2e6))) + (u8.length > 2e6 ? dec.decode(u8.subarray(Math.max(2e6, u8.length - 262144))) : '');
    if (extra) s += '\n' + extra;
    const out = [];
    for (const [kind, label, re] of INDICATORS) {
      const m = re.exec(s);
      if (m) {
        const a = Math.max(0, m.index - 24), b = Math.min(s.length, m.index + m[0].length + 40);
        out.push({ kind, label, offset: m.index, context: s.slice(a, b).replace(/[^\x20-\x7e]/g, '·') });
      }
    }
    return out;
  }

  /* ---------- quantisation-table analysis ---------- */
  const STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77,
    24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
  const STD_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99].concat(new Array(32).fill(99));
  const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
    58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
  FX.ZIGZAG = ZIGZAG;
  function ijgTable(std, q) {
    const s = q < 50 ? 5000 / q : 200 - 2 * q;
    return std.map((v) => FX.clamp(Math.floor((v * s + 50) / 100), 1, 255));
  }
  /** Estimate JPEG quality from a (zig-zag ordered) quantisation table. */
  function estimateQuality(zz, chroma) {
    const nat = new Array(64);
    for (let i = 0; i < 64; i++) nat[ZIGZAG[i]] = zz[i];
    const std = chroma ? STD_CHROMA : STD_LUMA;
    let best = { q: 0, err: Infinity };
    for (let q = 1; q <= 100; q++) {
      const t = ijgTable(std, q);
      let e = 0;
      for (let i = 0; i < 64; i++) e += (t[i] - nat[i]) * (t[i] - nat[i]);
      if (e < best.err) best = { q, err: e };
    }
    return { quality: best.q, exact: best.err === 0, rms: Math.sqrt(best.err / 64), natural: nat };
  }

  /* ---------- top-level ---------- */
  FX.parseFile = async function (buffer, file) {
    const u8 = new Uint8Array(buffer);
    const format = sniff(u8, file ? file.name : '');
    const info = { format, size: u8.length, name: file ? file.name : '', declaredType: file ? file.type : '', jpeg: null, png: null, gif: null, webp: null, exif: null, xmp: null,
      icc: null, trailing: null, warnings: [], indicators: [], qualityInfo: null, structure: [] };
    const ext = ((info.name.split('.').pop() || '') + '').toLowerCase();
    const extMap = { jpg: 'JPEG', jpeg: 'JPEG', jpe: 'JPEG', jfif: 'JPEG', jif: 'JPEG', pjpeg: 'JPEG', pjp: 'JPEG', png: 'PNG', apng: 'PNG', gif: 'GIF', webp: 'WEBP', bmp: 'BMP', dib: 'BMP', tif: 'TIFF', tiff: 'TIFF',
      heic: 'HEIC', heif: 'HEIC', hif: 'HEIC', avif: 'AVIF', jxl: 'JXL', jp2: 'JP2', j2k: 'JP2', jpf: 'JP2', jpx: 'JP2', j2c: 'JP2', psd: 'PSD', psb: 'PSD', tga: 'TGA', qoi: 'QOI', dds: 'DDS', hdr: 'HDR', exr: 'EXR',
      pbm: 'PNM', pgm: 'PNM', ppm: 'PNM', pnm: 'PNM', pam: 'PNM', pfm: 'PNM', pcx: 'PCX', ico: 'ICO', cur: 'CUR', svg: 'SVG', orf: 'ORF', rw2: 'RW2', raf: 'RAF', cr3: 'CR3', x3f: 'X3F', mrw: 'MRW' };
    for (const k in RAW_EXT) extMap[k] = 'TIFF';
    if (RAW_EXT[ext] && (format === 'TIFF')) info.raw = RAW_EXT[ext];
    if (['ORF', 'RW2', 'RAF', 'CR3', 'X3F', 'MRW'].includes(format)) info.raw = { ORF: 'Olympus ORF', RW2: 'Panasonic RW2', RAF: 'Fujifilm RAF', CR3: 'Canon CR3', X3F: 'Sigma X3F', MRW: 'Minolta MRW' }[format];
    if (info.name && extMap[ext] && extMap[ext] !== format && !(format === 'ISOBMFF') && !(ext === 'raw' && info.raw))
      info.warnings.push(`File extension ".${ext}" does not match the real format (${format}) – the file was renamed or converted`);
    if (file && file.type) {
      const mimeFmt = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/apng': 'PNG', 'image/gif': 'GIF', 'image/webp': 'WEBP', 'image/bmp': 'BMP', 'image/tiff': 'TIFF', 'image/avif': 'AVIF', 'image/heic': 'HEIC', 'image/heif': 'HEIC', 'image/jxl': 'JXL', 'image/jp2': 'JP2', 'image/svg+xml': 'SVG', 'image/vnd.adobe.photoshop': 'PSD', 'image/x-icon': 'ICO', 'image/vnd.microsoft.icon': 'ICO' }[file.type];
      if (mimeFmt && mimeFmt !== format && format !== 'ISOBMFF') info.warnings.push(`Declared MIME type ${file.type} does not match file signature (${format})`);
    }
    try {
      if (format === 'JPEG') {
        const j = (info.jpeg = parseJPEG(u8));
        info.exif = j.exif; info.xmp = j.xmp; info.icc = j.icc; info.trailing = j.trailing;
        info.warnings.push(...j.warnings);
        const qi = {};
        if (j.qt[0]) qi.luma = estimateQuality(j.qt[0], false);
        if (j.qt[1]) qi.chroma = estimateQuality(j.qt[1], true);
        qi.tables = j.qt;
        qi.hash = FX.md5(new Uint8Array([].concat(j.qt[0] || [], j.qt[1] || [])));
        info.qualityInfo = qi;
      } else if (format === 'PNG') {
        const p = (info.png = await parsePNG(u8));
        info.exif = p.exif; info.trailing = p.trailing; info.icc = p.icc;
        info.warnings.push(...p.warnings);
        if (p.crcErrors.length) info.warnings.push('PNG chunk CRC errors: ' + p.crcErrors.join(', ') + ' – data was modified without recomputing checksums');
        const x = p.text.find((t) => t.keyword === 'XML:com.adobe.xmp');
        if (x) info.xmp = x.text;
      } else if (format === 'GIF') {
        const gf = (info.gif = parseGIF(u8)); info.trailing = gf.trailing; info.warnings.push(...gf.warnings);
      } else if (format === 'WEBP') {
        const w = (info.webp = parseWebP(u8)); info.exif = w.exif; info.xmp = w.xmp; info.trailing = w.trailing; info.warnings.push(...w.warnings);
      } else if (format === 'TIFF' || format === 'ORF' || format === 'RW2') {
        info.exif = parseTIFF(u8, 0);
        if (info.exif) {
          const x = info.exif.sections.IFD0 && info.exif.sections.IFD0.find((t) => t.name === 'XMP');
          if (x && x.value instanceof Uint8Array) info.xmp = new TextDecoder('utf-8', { fatal: false }).decode(x.value);
          if (!info.raw && /^(Canon|NIKON|SONY|OLYMPUS|PENTAX|FUJIFILM|Panasonic|LEICA|Hasselblad|Phase One)/i.test(info.exif.flat.Make || '') && info.exif.sections.IFD0 && info.exif.sections.IFD0.some((t) => t.name === 'DNGVersion' || t.tag === 0x014a)) info.raw = 'Camera RAW (' + info.exif.flat.Make + ')';
          if (info.exif.sections.IFD0 && info.exif.sections.IFD0.some((t) => t.name === 'DNGVersion')) info.raw = 'Adobe DNG';
        }
      } else if (format === 'HEIC' || format === 'AVIF' || format === 'ISOBMFF' || format === 'CR3' || format === 'JXL' || format === 'JP2') {
        const s = new TextDecoder('latin1').decode(u8.subarray(0, Math.min(u8.length, 8e6)));
        let i = s.indexOf('Exif\0\0');
        if (i >= 0) info.exif = parseTIFF(u8, i + 6);
        if (!info.exif && (i = s.indexOf('CMT1')) >= 0) info.exif = parseTIFF(u8, i + 4); // Canon CR3: IFD0 box
        if (!info.exif && format === 'JXL' && (i = s.indexOf('Exif')) >= 0) info.exif = parseTIFF(u8, i + 8) || parseTIFF(u8, i + 4);
        if (format === 'CR3' && info.exif) { const j = s.indexOf('CMT2'); if (j >= 0) { const e2 = parseTIFF(u8, j + 4); if (e2) { Object.assign(info.exif.flat, e2.flat); info.exif.sections.Exif = (e2.sections.IFD0 || []); info.exif.tagCount += e2.tagCount; } } }
        const xi = s.indexOf('<x:xmpmeta');
        if (xi >= 0) { const xe = s.indexOf('</x:xmpmeta>', xi); info.xmp = s.slice(xi, xe > 0 ? xe + 12 : xi + 20000); }
        if (format === 'JXL') info.jxlLossless = false;
      } else if (format === 'PSD') {
        const ps = (info.psd = parsePSD(u8)); info.exif = ps.exif; info.xmp = ps.xmp; info.icc = ps.icc; info.warnings.push(...ps.warnings);
      } else if (format === 'SVG') {
        const sv = (info.svg = parseSVG(u8)); info.xmp = sv.metadata && /xmpmeta/.test(sv.metadata) ? sv.metadata : null;
      } else if (format === 'RAF') {
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        if (u8.length > 92) { const jo = dv.getUint32(84), jl = dv.getUint32(88); if (jo + jl <= u8.length && u8[jo] === 0xff && u8[jo + 1] === 0xd8) { const inner = parseJPEG(u8.subarray(jo, jo + jl)); info.exif = inner.exif; info.rafPreview = { offset: jo, length: jl }; } }
        info.camera = FX.ascii(u8, 28, 32).replace(/\0.*$/, '');
      } else if (format === 'ICO' || format === 'CUR') {
        const n = u8[4] | (u8[5] << 8); info.ico = { entries: n, sizes: [] };
        for (let k = 0; k < n && 6 + k * 16 + 16 <= u8.length; k++) info.ico.sizes.push(`${u8[6 + k * 16] || 256}×${u8[7 + k * 16] || 256}`);
      } else if (format === 'TGA') {
        const idLen = u8[0]; info.tga = { type: u8[2], bpp: u8[16], id: idLen ? FX.ascii(u8, 18, idLen) : '' };
        if (u8.length > 44 && FX.ascii(u8, u8.length - 18, 16) === 'TRUEVISION-XFILE') { const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), eo = dv.getUint32(u8.length - 26, true); if (eo && eo + 495 <= u8.length) { info.tga.author = FX.ascii(u8, eo + 2, 41).replace(/\0.*$/, ''); info.tga.comment = FX.ascii(u8, eo + 43, 324).replace(/\0+/g, ' ').trim(); info.tga.software = FX.ascii(u8, eo + 426, 41).replace(/\0.*$/, ''); } }
      } else if (format === 'PNM') {
        const hd = FX.ascii(u8, 0, Math.min(u8.length, 2048)); info.pnm = { comments: (hd.match(/#[^\n]*/g) || []).map((c) => c.slice(1).trim()) };
      } else if (format === 'HDR') {
        const hd = FX.ascii(u8, 0, Math.min(u8.length, 4096)); info.hdrHeader = hd.slice(0, hd.indexOf('\n\n') > 0 ? hd.indexOf('\n\n') : 600);
      } else if (format === 'EXR') {
        const hd = FX.ascii(u8, 0, Math.min(u8.length, 65536)); info.exrAttrs = (hd.match(/[a-zA-Z]{3,}\0[a-z0-9]{2,}\0/g) || []).slice(0, 40).map((m) => m.split('\0')[0]);
      }
    } catch (err) {
      info.warnings.push('Parser error: ' + err.message);
    }
    if (info.trailing && info.trailing.length > 0) {
      info.trailing.kind = sniffBlob(u8, info.trailing.offset);
      info.trailing.preview = FX.hexdump(u8, info.trailing.offset, 64);
    }
    const ranges = (info.jpeg && info.jpeg.metaRanges) || (info.png && info.png.metaRanges) || (info.webp && info.webp.metaRanges) || (info.psd && info.psd.metaRanges) || null;
    const extraText = [info.xmp || '', info.exif ? Object.values(info.exif.flat).join('\n') : '', info.png ? info.png.text.map((t) => t.keyword + ': ' + t.text).join('\n') : '', info.gif ? info.gif.comments.join('\n') + info.gif.apps.join('\n') : '', info.svg ? info.svg.text.slice(0, 2e6) : '', info.tga ? [info.tga.id, info.tga.software, info.tga.comment].join('\n') : '', info.pnm ? info.pnm.comments.join('\n') : ''].join('\n');
    info.indicators = scanIndicators(u8, ranges || (info.gif || info.svg || info.tga || info.pnm ? [] : null), extraText);
    // phone cameras legitimately append secondary images / videos after the primary JPEG
    if (info.trailing && info.trailing.length) {
      const x = info.xmp || '';
      if (info.trailing.kind === 'JPEG image' && (info.jpeg && info.jpeg.mpf || /hdrgm:|GainMap|Container:Directory|GDepth|GImage/.test(x))) info.trailing.benign = 'Secondary image of a multi-picture JPEG (MPF / HDR gain map / depth map), written by the camera';
      else if (info.trailing.kind === 'MP4/MOV video' && /MicroVideo|MotionPhoto|Container:Directory/.test(x)) info.trailing.benign = 'Embedded Motion Photo video, written by the camera app';
      else if (/MotionPhoto_Data|SEFH/.test(FX.ascii(u8, Math.max(info.trailing.offset, u8.length - 4096), 4096))) info.trailing.benign = 'Samsung Motion Photo / SEF trailer, written by the camera app';
    }
    if (info.xmp && /<rdf:|<x:xmpmeta/.test(info.xmp)) {
      const get = (re) => { const m = re.exec(info.xmp); return m ? m[1] : null; };
      info.xmpSummary = {
        CreatorTool: get(/xmp:CreatorTool(?:>|=")([^<"]+)/), CreateDate: get(/xmp:CreateDate(?:>|=")([^<"]+)/), ModifyDate: get(/xmp:ModifyDate(?:>|=")([^<"]+)/),
        MetadataDate: get(/xmp:MetadataDate(?:>|=")([^<"]+)/), DocumentID: get(/xmpMM:DocumentID(?:>|=")([^<"]+)/), OriginalDocumentID: get(/xmpMM:OriginalDocumentID(?:>|=")([^<"]+)/),
        InstanceID: get(/xmpMM:InstanceID(?:>|=")([^<"]+)/), DerivedFrom: get(/stRef:documentID(?:>|=")([^<"]+)/),
      };
      for (const k of Object.keys(info.xmpSummary)) if (!info.xmpSummary[k]) delete info.xmpSummary[k];
    }
    return info;
  };
  /** true when the stored pixels went through lossy compression (pixel LSBs carry no hidden data). */
  FX.isLossy = (info) => {
    const f = info.format;
    if (f === 'JPEG' || f === 'HEIC' || f === 'AVIF' || f === 'JP2') return true;
    if (f === 'WEBP') return !(info.webp && info.webp.lossless);
    if (f === 'JXL') return !info.jxlLossless;
    if (f === 'DDS') return !!(info.decode && /DXT|BC/.test(info.decode.codec || ''));
    if (info.decode && /JPEG/.test(info.decode.codec || '')) return true;
    return false;
  };
  FX.parseTIFF = parseTIFF;
  FX.parseJPEG = parseJPEG;
  FX.sniff = sniff;
  FX.estimateQuality = estimateQuality;
  FX.ijgTable = ijgTable;
  FX.STD_LUMA = STD_LUMA;
  FX.STD_CHROMA = STD_CHROMA;
})(typeof window !== 'undefined' ? window : globalThis);

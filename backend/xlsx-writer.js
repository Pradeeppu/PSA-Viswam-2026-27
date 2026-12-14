// Minimal .xlsx writer for the templates we hand out: styled cells, column widths, frozen
// panes, dropdown/number validation and formulas. Uses only Node's zlib, so no extra
// dependencies. (The xlsx package's free edition cannot write styles or validation.)
//
// buildWorkbook({ styles, sheets }) -> Buffer
//   styles: { name: { bold, italic, size, color, fill, wrap, align, valign, border, numFmt } }
//   sheets: [{ name, tabColor, showGridLines, freeze: 'D3', columns: [width, ...],
//              rows: [{ height, cells: [value | { v, f, s } | null] }],
//              validations: [{ sqref, type: 'list'|'whole', list, min, max, error, errorTitle, warningOnly }] }]

const zlib = require('zlib');

const esc = (s) => String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function colName(index) { // 0 -> A
    let n = index + 1, s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
}

// ---------- styles.xml ----------

function buildStyles(styleDefs) {
    const fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    const numFmts = [];
    const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    const index = {};
    const intern = (list, xml) => { let i = list.indexOf(xml); if (i < 0) { list.push(xml); i = list.length - 1; } return i; };

    for (const [name, d] of Object.entries(styleDefs || {})) {
        const font = `<font>${d.bold ? '<b/>' : ''}${d.italic ? '<i/>' : ''}<sz val="${d.size || 11}"/>`
            + `${d.color ? `<color rgb="FF${d.color}"/>` : ''}<name val="Calibri"/></font>`;
        const fontId = intern(fonts, font);
        const fillId = d.fill ? intern(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${d.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
        const side = d.border ? `<left style="thin"><color rgb="FF${d.border}"/></left><right style="thin"><color rgb="FF${d.border}"/></right><top style="thin"><color rgb="FF${d.border}"/></top><bottom style="thin"><color rgb="FF${d.border}"/></bottom><diagonal/>` : null;
        const borderId = side ? intern(borders, `<border>${side}</border>`) : 0;
        let numFmtId = 0;
        if (d.numFmt) {
            numFmtId = 164 + intern(numFmts, d.numFmt);
        }
        const align = (d.wrap || d.align || d.valign)
            ? `<alignment${d.align ? ` horizontal="${d.align}"` : ''}${d.valign ? ` vertical="${d.valign}"` : ''}${d.wrap ? ' wrapText="1"' : ''}/>` : '';
        xfs.push(`<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"`
            + `${numFmtId ? ' applyNumberFormat="1"' : ''} applyFont="1"${fillId ? ' applyFill="1"' : ''}${borderId ? ' applyBorder="1"' : ''}`
            + `${align ? ` applyAlignment="1">${align}</xf>` : '/>'}`);
        index[name] = xfs.length - 1;
    }

    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts>` : '')
        + `<fonts count="${fonts.length}">${fonts.join('')}</fonts>`
        + `<fills count="${fills.length}">${fills.join('')}</fills>`
        + `<borders count="${borders.length}">${borders.join('')}</borders>`
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
        + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
        + '</styleSheet>';
    return { xml, index };
}

// ---------- worksheet ----------

function buildSheet(sheet, styleIndex, isActive) {
    const parts = [];
    parts.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
    if (sheet.tabColor) parts.push(`<sheetPr><tabColor rgb="FF${sheet.tabColor}"/></sheetPr>`);

    let view = `<sheetView workbookViewId="0"${isActive ? ' tabSelected="1"' : ''}${sheet.showGridLines === false ? ' showGridLines="0"' : ''}>`;
    if (sheet.freeze) {
        const m = /^([A-Z]+)(\d+)$/.exec(sheet.freeze);
        const xSplit = m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const ySplit = Number(m[2]) - 1;
        const pane = xSplit && ySplit ? 'bottomRight' : xSplit ? 'topRight' : 'bottomLeft';
        view += `<pane${xSplit ? ` xSplit="${xSplit}"` : ''}${ySplit ? ` ySplit="${ySplit}"` : ''} topLeftCell="${sheet.freeze}" activePane="${pane}" state="frozen"/>`
            + `<selection pane="${pane}" activeCell="${sheet.freeze}" sqref="${sheet.freeze}"/>`;
    }
    parts.push(`<sheetViews>${view}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`);

    if (sheet.columns && sheet.columns.length) {
        parts.push('<cols>' + sheet.columns.map((w, i) => w ? `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>` : '').join('') + '</cols>');
    }

    parts.push('<sheetData>');
    (sheet.rows || []).forEach((row, r) => {
        if (!row) return;
        const cells = (row.cells || []).map((cell, c) => {
            if (cell === null || cell === undefined) return '';
            const spec = typeof cell === 'object' ? cell : { v: cell };
            const ref = `${colName(c)}${r + 1}`;
            const s = spec.s !== undefined ? ` s="${styleIndex[spec.s] ?? 0}"` : '';
            if (spec.f) return `<c r="${ref}"${s}><f>${esc(spec.f)}</f></c>`;
            if (spec.v === null || spec.v === undefined || spec.v === '') return s ? `<c r="${ref}"${s}/>` : '';
            if (typeof spec.v === 'number') return `<c r="${ref}"${s}><v>${spec.v}</v></c>`;
            return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(spec.v)}</t></is></c>`;
        }).join('');
        const ht = row.height ? ` ht="${row.height}" customHeight="1"` : '';
        parts.push(`<row r="${r + 1}"${ht}>${cells}</row>`);
    });
    parts.push('</sheetData>');

    if (sheet.validations && sheet.validations.length) {
        parts.push(`<dataValidations count="${sheet.validations.length}">`);
        for (const v of sheet.validations) {
            const common = ` allowBlank="1" showErrorMessage="1"${v.warningOnly ? ' errorStyle="warning"' : ''}`
                + `${v.errorTitle ? ` errorTitle="${esc(v.errorTitle)}"` : ''}${v.error ? ` error="${esc(v.error)}"` : ''} sqref="${v.sqref}"`;
            if (v.type === 'list') {
                parts.push(`<dataValidation type="list"${common}><formula1>"${esc(v.list.join(','))}"</formula1></dataValidation>`);
            } else {
                // 'whole' (a whole number from min to max) or 'textLength' (min to max characters)
                const type = v.type === 'textLength' ? 'textLength' : 'whole';
                parts.push(`<dataValidation type="${type}" operator="between"${common}><formula1>${v.min}</formula1><formula2>${v.max}</formula2></dataValidation>`);
            }
        }
        parts.push('</dataValidations>');
    }
    parts.push('<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>');
    if (sheet.landscape) parts.push('<pageSetup orientation="landscape"/>');
    parts.push('</worksheet>');
    return parts.join('');
}

// ---------- zip (deflate) ----------

function zip(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    // 1980-01-01 00:00, so the output depends only on the content
    const time = 0, date = (0 << 9) | (1 << 5) | 1;
    for (const { name, data } of files) {
        const nameBuf = Buffer.from(name, 'utf8');
        const raw = Buffer.from(data, 'utf8');
        const deflated = zlib.deflateRawSync(raw);
        const crc = zlib.crc32(raw) >>> 0;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(8, 8);      // deflate
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(deflated.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, nameBuf, deflated);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt16LE(time, 12);
        central.writeUInt16LE(date, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(deflated.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);

        offset += local.length + nameBuf.length + deflated.length;
    }
    const centralSize = centrals.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}

// ---------- workbook ----------

function buildWorkbook({ styles, sheets, title }) {
    const { xml: stylesXml, index } = buildStyles(styles);
    const sheetFiles = sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: buildSheet(s, index, i === 0) }));

    const files = [
        {
            name: '[Content_Types].xml',
            data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                + '<Default Extension="xml" ContentType="application/xml"/>'
                + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
                + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
                + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
                + '</Types>'
        },
        {
            name: '_rels/.rels',
            data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
                + '</Relationships>'
        },
        {
            name: 'docProps/core.xml',
            data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">'
                + `<dc:title>${esc(title || '')}</dc:title><dc:creator>NorthSouth Foundation</dc:creator></cp:coreProperties>`
        },
        {
            name: 'xl/workbook.xml',
            data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                + '<bookViews><workbookView activeTab="0"/></bookViews><sheets>'
                + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
                + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'
        },
        {
            name: 'xl/_rels/workbook.xml.rels',
            data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
                + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
                + '</Relationships>'
        },
        { name: 'xl/styles.xml', data: stylesXml },
        ...sheetFiles
    ];
    return zip(files);
}

module.exports = { buildWorkbook, colName };

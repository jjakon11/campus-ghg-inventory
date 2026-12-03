const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let k = 0; k < 8; k += 1) {
      value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU16(view, offset, value) {
  view.setUint16(offset, value, true);
}

function writeU32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true);
}

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function readStoredZip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = [];
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    if (method !== 0) throw new Error("範本不是可直接保留的 Stored ZIP 格式。");
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(bytes.slice(nameStart, nameStart + nameLength));
    entries.push({ name, data: bytes.slice(dataStart, dataStart + compressedSize) });
    offset = dataStart + compressedSize;
  }
  if (!entries.length) throw new Error("無法讀取 Excel 範本內容。");
  return entries;
}

export function createStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : encoder.encode(entry.data);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    writeU32(localView, 0, 0x04034b50);
    writeU16(localView, 4, 20);
    writeU16(localView, 6, 0x0800);
    writeU16(localView, 8, 0);
    writeU32(localView, 14, crc);
    writeU32(localView, 18, data.length);
    writeU32(localView, 22, data.length);
    writeU16(localView, 26, nameBytes.length);
    local.set(nameBytes, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    writeU32(centralView, 0, 0x02014b50);
    writeU16(centralView, 4, 20);
    writeU16(centralView, 6, 20);
    writeU16(centralView, 8, 0x0800);
    writeU16(centralView, 10, 0);
    writeU32(centralView, 16, crc);
    writeU32(centralView, 20, data.length);
    writeU32(centralView, 24, data.length);
    writeU16(centralView, 28, nameBytes.length);
    writeU32(centralView, 42, localOffset);
    central.set(nameBytes, 46);
    centralParts.push(central);
    localOffset += local.length + data.length;
  }
  const centralDirectory = concatBytes(centralParts);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  writeU32(endView, 0, 0x06054b50);
  writeU16(endView, 8, entries.length);
  writeU16(endView, 10, entries.length);
  writeU32(endView, 12, centralDirectory.length);
  writeU32(endView, 16, localOffset);
  return concatBytes([...localParts, centralDirectory, end]);
}

function xmlEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function columnName(index) {
  let result = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function numberValue(value, maxDecimals = 10) {
  if (value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  return Number(number.toFixed(maxDecimals));
}

function cellXml(address, value, style = "") {
  if (value === "" || value === null || value === undefined) return "";
  const styleAttribute = style === "" ? "" : ` s="${style}"`;
  if (typeof value === "number" && Number.isFinite(value)) {
    return `<c r="${address}"${styleAttribute}><v>${value}</v></c>`;
  }
  return `<c r="${address}"${styleAttribute} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function patchSheet(xml, startRow, rows, maxColumns) {
  const rowPattern = /<row\b[^>]*\br="(\d+)"[^>]*(?:\/>|>[\s\S]*?<\/row>)/g;
  const sheetDataMatch = xml.match(/<sheetData>([\s\S]*?)<\/sheetData>/);
  if (!sheetDataMatch) throw new Error("範本工作表缺少 sheetData。");
  const preserved = [];
  let match;
  while ((match = rowPattern.exec(sheetDataMatch[1])) !== null) {
    if (Number(match[1]) < startRow) preserved.push(match[0]);
  }
  const prototypeMatch = [...sheetDataMatch[1].matchAll(rowPattern)].find((item) => Number(item[1]) === startRow);
  const prototype = prototypeMatch?.[0] || "";
  const rowAttributeText = prototype.match(/<row\b([^>]*)/)?.[1] || "";
  const rowAttributes = rowAttributeText
    .replace(/\s+r="[^"]*"/g, "")
    .replace(/\s+spans="[^"]*"/g, "");
  const styles = {};
  for (const cell of prototype.matchAll(/<c\b([^>]*)>/g)) {
    const address = cell[1].match(/\br="([A-Z]+)\d+"/)?.[1];
    const style = cell[1].match(/\bs="(\d+)"/)?.[1];
    if (address && style) styles[address] = style;
  }
  const created = rows.map((row, rowIndex) => {
    const rowNumber = startRow + rowIndex;
    const cells = row.map((value, colIndex) => {
      const column = columnName(colIndex);
      return cellXml(`${column}${rowNumber}`, value, styles[column] || "");
    }).join("");
    return `<row r="${rowNumber}"${rowAttributes}>${cells}</row>`;
  });
  const newSheetData = `<sheetData>${preserved.join("")}${created.join("")}</sheetData>`;
  let output = xml.replace(/<sheetData>[\s\S]*?<\/sheetData>/, newSheetData);
  const lastRow = Math.max(startRow - 1, startRow + rows.length - 1);
  const dimension = `A1:${columnName(maxColumns - 1)}${lastRow}`;
  output = output.replace(/<dimension\b[^>]*\bref="[^"]*"[^>]*\/>/, `<dimension ref="${dimension}"/>`);
  return output;
}

function valuesForBasic(project) {
  const b = project.basic;
  const regulated = b.registrationType === "依法盤查登錄";
  const verified = b.verified === "是";
  return [[
    b.inventoryYear,
    b.controlNumber,
    b.schoolName,
    b.taxId,
    b.principalName,
    b.contactName,
    b.contactPhone,
    b.contactEmail,
    b.fax,
    b.registrationType,
    regulated ? b.regulatedIndustryCode : "",
    regulated ? b.regulatedConditionCode : "",
    b.verified,
    verified ? b.verificationBodyCode : "",
    verified ? b.verificationBodyName : "",
    b.note,
  ]];
}

function gasMarkers(source) {
  const gases = new Set((source.gasFactors || []).map((item) => item.gas));
  return ["CO2", "CH4", "N2O", "HFCs", "PFCs", "SF6", "NF3"].map((gas) => gases.has(gas) ? "V" : "");
}

function v5GasColumns(source) {
  const seen = new Set();
  const factors = (source.gasFactors || []).filter((item) => {
    if (!item.gas || seen.has(item.gas)) return false;
    seen.add(item.gas);
    return true;
  }).slice(0, 3);
  const columns = [];
  for (let index = 0; index < 3; index += 1) {
    const item = factors[index] || {};
    columns.push(
      item.gas || "",
      numberValue(item.factor),
      item.factorUnit || "",
      item.factorSource || "",
      item.factorKind || (item.gas ? "國家排放係數" : ""),
      numberValue(item.exportGwp ?? item.gwp),
    );
  }
  return columns;
}

function valuesForSource(source) {
  return [
    source.campusId,
    source.equipmentId,
    source.equipmentCode,
    source.equipmentName,
    source.department,
    source.location || source.building,
    source.ownership,
    numberValue(source.quantity, 0),
    source.used,
    source.materialCode,
    source.materialName,
    source.biomass,
    source.directIndirect,
    source.emissionType,
    source.category,
    source.otherCategory,
    numberValue(source.removalRate, 2),
    source.energySource,
    ...gasMarkers(source),
    source.note,
    numberValue(source.activityData, 4),
    source.activityUnit,
    numberValue(source.allocationPercent, 2),
    source.dataSource,
    source.preservationUnit,
    source.measurementFrequency,
    source.instrument,
    source.heatSource,
    numberValue(source.heatValue, 10),
    source.heatUnit,
    numberValue(source.carbonContent, 4),
    source.heatSourceDetail,
    source.calculationMethod,
    ...v5GasColumns(source),
  ];
}

function buildV5Rows(project) {
  const campuses = project.campuses || [];
  const sources = project.sources || [];
  return {
    "表1事業基本資料": valuesForBasic(project),
    "表1-1事業基本資料-目的事業主管機關": [["CA0003", "教育部", project.basic.schoolCode]],
    "表1-2事業基本資料-行業別": [["8550", "大專校院"]],
    "表2邊界設定": campuses.map((c) => [c.id, c.name, c.type, c.taxId || project.basic.taxId, c.city, c.district, c.postalCode, c.address, c.note]),
    "表2-1邊界設定-電號資料": campuses.map((c) => [
      c.id,
      c.meterAvailable,
      c.meterAvailable === "是" ? c.meterNumber : "",
      c.meterAvailable === "否" ? c.meterUnavailableReason : "",
      c.meterNote,
      c.meterAvailable === "是" ? c.sharedMeter : "",
    ]),
    "表2-2邊界設定-營運期間": campuses.flatMap((c) => (c.operatingPeriods?.length ? c.operatingPeriods : [{ startDate: c.startDate, endDate: c.endDate }]).filter((p) => p.startDate || p.endDate).map((p) => [c.id, p.startDate, p.endDate])),
    "表2-3邊界設定-未納入計算之排放源": (project.exclusions || []).map((item) => [item.campusId, item.sourceName, item.address, item.reason]),
    "表3-排放源定性及定量": sources.map(valuesForSource),
    "表4-檢測方法及檢測日期": sources.filter((item) => item.detection?.labName).map((item) => [
      item.campusId, item.equipmentId, item.equipmentCode, item.equipmentName,
      item.materialCode, item.materialName, item.directIndirect, item.emissionType,
      item.detection.labName, item.detection.qualification, item.detection.parameterType,
      numberValue(item.detection.parameterValue, 10), item.detection.parameterUnit,
      item.detection.method, item.detection.methodCode, item.detection.startDate,
      item.detection.endDate, item.detection.frequency, item.detection.frequencyUnit,
    ]),
  };
}

export function buildV5Workbook(project, officialData, templateArrayBuffer) {
  const entries = readStoredZip(templateArrayBuffer);
  const rowMap = buildV5Rows(project);
  const patched = entries.map((entry) => {
    const config = officialData.v5Sheets.find((sheet) => sheet.sheetPath === entry.name);
    if (!config) return entry;
    const rows = rowMap[config.name] || [];
    return { ...entry, data: encoder.encode(patchSheet(decoder.decode(entry.data), config.startRow, rows, config.headers.length)) };
  });
  return createStoredZip(patched);
}

export async function exportV5(project, officialData, templateUrl) {
  const response = await fetch(templateUrl);
  if (!response.ok) throw new Error(`無法載入 V5 範本（HTTP ${response.status}）。`);
  const workbook = buildV5Workbook(project, officialData, await response.arrayBuffer());
  return new Blob([workbook], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

function workbookXml(sheetNames) {
  const sheets = sheetNames.map((name, index) => `<sheet name="${xmlEscape(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets}</sheets></workbook>`;
}

function simpleSheet(rows, { titleRows = [], headerRows = [], freezeRow = 0, widths = [] } = {}) {
  const rowXml = rows.map((row, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const style = titleRows.includes(rowNumber) ? "1" : headerRows.includes(rowNumber) ? "2" : "";
    return `<row r="${rowNumber}">${row.map((value, colIndex) => cellXml(`${columnName(colIndex)}${rowNumber}`, value, style)).join("")}</row>`;
  }).join("");
  const maxColumns = Math.max(1, ...rows.map((row) => row.length));
  const columnXml = widths.length ? `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>` : "";
  const pane = freezeRow ? `<pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${columnName(maxColumns - 1)}${Math.max(1, rows.length)}"/><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/>${columnXml}<sheetData>${rowXml}</sheetData></worksheet>`;
}

function inventoryStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Arial Unicode MS"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="14"/><name val="Arial Unicode MS"/></font><font><b/><color rgb="FF123C30"/><sz val="11"/><name val="Arial Unicode MS"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF174C3C"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7F2ED"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFD8DFDC"/></left><right style="thin"><color rgb="FFD8DFDC"/></right><top style="thin"><color rgb="FFD8DFDC"/></top><bottom style="thin"><color rgb="FFD8DFDC"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment wrapText="1" vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

export function exportInventory(project, results) {
  const summaryRows = [
    ["大專校院溫室氣體排放量清冊"],
    ["學校名稱", project.basic.schoolName],
    ["盤查年度", project.basic.inventoryYear],
    ["Scope 1（公噸 CO2e）", numberValue(results.scope1, 4)],
    ["Scope 2（公噸 CO2e）", numberValue(results.scope2, 4)],
    ["總排放量（公噸 CO2e）", numberValue(results.total, 4)],
    [],
    ["排放型式", "排放量（公噸 CO2e）"],
    ...Object.entries(results.byType).map(([key, value]) => [key, numberValue(value, 4)]),
  ];
  const detailRows = [["分據點", "建築物", "設備編號", "設備名稱", "排放型式", "原燃物料", "活動數據", "單位", "Scope", "CO2e（公噸）", "計算式", "係數來源"]];
  for (const item of results.sources) {
    detailRows.push([
      item.campusId, item.building, item.equipmentId, item.equipmentName, item.emissionType,
      item.materialName, numberValue(item.activityData, 4), item.activityUnit, item.scope,
      numberValue(item.totalTons, 4), item.formulaSummary, item.factorSourceSummary,
    ]);
  }
  const names = ["盤查結果", "排放源明細"];
  const entries = [
    { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>` },
    { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: workbookXml(names) },
    { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", data: inventoryStylesXml() },
    { name: "xl/worksheets/sheet1.xml", data: simpleSheet(summaryRows, { titleRows: [1], headerRows: [8], widths: [32, 24] }) },
    { name: "xl/worksheets/sheet2.xml", data: simpleSheet(detailRows, { headerRows: [1], freezeRow: 1, widths: [14, 18, 14, 24, 14, 24, 14, 12, 12, 18, 42, 32] }) },
  ];
  return new Blob([createStoredZip(entries)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}


import {
  STORAGE_KEY,
  applyPreset,
  calculateProject,
  defaultCampus,
  defaultProject,
  defaultSource,
  normalizeProject,
  uid,
  validateProject,
} from "./calculations.js";
import { downloadBlob, exportInventory, exportV5 } from "./xlsx.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const DATA_URL = "./assets/data/official-data.json";
const TEMPLATE_URL = "./assets/templates/大專校院_V5_匯入範本.xlsx";

let officialData;
let project;
let currentStep = 1;
let sourceDraft = null;
let editingSourceIndex = -1;
let saveTimer;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function selected(value, expected) {
  return String(value ?? "") === String(expected ?? "") ? " selected" : "";
}

function formatNumber(value, digits = 4) {
  return Number(value || 0).toLocaleString("zh-TW", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function rocDateStamp() {
  const now = new Date();
  return `${now.getFullYear() - 1911}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
}

function safeFilename(value) {
  return String(value || "大專校院").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60);
}

function field({ label, name, value = "", type = "text", options, hint = "", required = false, full = false, attrs = "" }) {
  const badge = required ? '<span class="required-badge">V5 必填</span>' : "";
  const control = options
    ? `<select data-${name.startsWith("basic.") ? "basic" : "field"}="${escapeHtml(name.replace("basic.", ""))}" ${attrs}>${options.map((option) => {
        const item = typeof option === "string" ? { value: option, label: option } : option;
        return `<option value="${escapeHtml(item.value)}"${selected(value, item.value)}>${escapeHtml(item.label)}</option>`;
      }).join("")}</select>`
    : type === "textarea"
      ? `<textarea data-${name.startsWith("basic.") ? "basic" : "field"}="${escapeHtml(name.replace("basic.", ""))}" ${attrs}>${escapeHtml(value)}</textarea>`
      : `<input type="${type}" value="${escapeHtml(value)}" data-${name.startsWith("basic.") ? "basic" : "field"}="${escapeHtml(name.replace("basic.", ""))}" ${attrs}>`;
  return `<div class="field${full ? " full-width" : ""}"><label>${escapeHtml(label)}${badge}</label>${control}${hint ? `<span class="field-hint">${escapeHtml(hint)}</span>` : ""}</div>`;
}

function saveProject() {
  project.updatedAt = new Date().toISOString();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
  const time = new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit" }).format(new Date());
  $("#save-state").textContent = `已自動儲存 ${time}`;
}

function scheduleSave() {
  $("#save-state").textContent = "儲存中…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProject, 350);
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.hidden = false;
  clearTimeout(element._timer);
  element._timer = setTimeout(() => { element.hidden = true; }, 2600);
}

function renderBasic() {
  const b = project.basic;
  $("#basic-teaching-form").innerHTML = [
    field({ label: "學校名稱", name: "basic.schoolName", value: b.schoolName, required: true }),
    field({ label: "盤查年度（民國）", name: "basic.inventoryYear", value: b.inventoryYear, type: "number", required: true, hint: "例如 114" }),
    field({ label: "盤查負責單位", name: "basic.responsibleUnit", value: b.responsibleUnit }),
    field({ label: "學生姓名", name: "basic.studentName", value: b.studentName, hint: "不寫入 V5 Excel" }),
    field({ label: "學號", name: "basic.studentId", value: b.studentId, hint: "不寫入 V5 Excel" }),
    field({ label: "組別", name: "basic.group", value: b.group, hint: "不寫入 V5 Excel" }),
  ].join("");
  $("#basic-v5-form").innerHTML = [
    field({ label: "管制編號", name: "basic.controlNumber", value: b.controlNumber, required: true, hint: "申請帳號所屬 8 碼管制編號" }),
    field({ label: "統一編號", name: "basic.taxId", value: b.taxId, required: true }),
    field({ label: "學校代碼", name: "basic.schoolCode", value: b.schoolCode, required: true, hint: "教育部核發之學校代碼" }),
    field({ label: "負責人姓名", name: "basic.principalName", value: b.principalName, required: true }),
    field({ label: "聯絡人姓名", name: "basic.contactName", value: b.contactName, required: true }),
    field({ label: "聯絡電話", name: "basic.contactPhone", value: b.contactPhone, required: true }),
    field({ label: "電子信箱", name: "basic.contactEmail", value: b.contactEmail, type: "email", required: true }),
    field({ label: "傳真", name: "basic.fax", value: b.fax }),
    field({ label: "登錄類型", name: "basic.registrationType", value: b.registrationType, required: true, options: ["依法盤查登錄", "自願性登錄"] }),
    ...(b.registrationType === "依法盤查登錄" ? [
      field({ label: "納管行業別", name: "basic.regulatedIndustryCode", value: b.regulatedIndustryCode, required: true, options: [{ value: "RIC0004", label: "RIC0004 大專校院" }] }),
      field({ label: "納管條件", name: "basic.regulatedConditionCode", value: b.regulatedConditionCode, required: true, options: [{ value: "RIT0001", label: "RIT0001 事業年外購電力合計二千萬度以上" }, { value: "RIT0002", label: "RIT0002 單一場所年外購電力一千萬度以上" }] }),
    ] : []),
    field({ label: "是否經查驗或確信", name: "basic.verified", value: b.verified, required: true, options: ["否", "是"] }),
    ...(b.verified === "是" ? [
      field({ label: "查驗／確信機構代碼", name: "basic.verificationBodyCode", value: b.verificationBodyCode, required: true }),
      field({ label: "查驗／確信機構名稱", name: "basic.verificationBodyName", value: b.verificationBodyName, required: true }),
    ] : []),
    field({ label: "備註", name: "basic.note", value: b.note, type: "textarea", full: true }),
  ].join("");
}

function cityOptions(value) {
  const cities = [...new Set(officialData.postalCodes.map((item) => item.city))];
  return `<option value="">請選擇</option>${cities.map((city) => `<option value="${escapeHtml(city)}"${selected(value, city)}>${escapeHtml(city)}</option>`).join("")}`;
}

function districtOptions(city, value) {
  return `<option value="">請選擇</option>${officialData.postalCodes.filter((item) => item.city === city).map((item) => `<option value="${escapeHtml(item.district)}"${selected(value, item.district)}>${escapeHtml(item.district)}</option>`).join("")}`;
}

function renderCampuses() {
  const container = $("#campus-list");
  if (!project.campuses.length) {
    container.innerHTML = '<div class="empty-state">尚未建立分據點。請先新增校本部或分校。</div>';
    return;
  }
  container.innerHTML = project.campuses.map((campus, index) => {
    const periods = campus.operatingPeriods?.length ? campus.operatingPeriods : [{ startDate: "", endDate: "" }];
    return `<article class="card record-card">
      <div class="card-heading"><div><h3>${escapeHtml(campus.id || `分據點 ${index + 1}`)} ${escapeHtml(campus.name)}</h3><p class="meta">${escapeHtml(campus.city)} ${escapeHtml(campus.district)} ${escapeHtml(campus.address)}</p></div><button type="button" class="danger-button" data-delete-campus="${index}">刪除</button></div>
      <div class="form-grid">
        ${campusField(index, "分據點編號", "id", campus.id, true, "D 加 5 碼數字")}
        ${campusField(index, "分據點名稱", "name", campus.name, true)}
        ${campusSelect(index, "分據點類型", "type", campus.type, officialData.options.campusTypes)}
        ${campusField(index, "統一編號", "taxId", campus.taxId || project.basic.taxId, true)}
        <div class="field"><label>縣市別<span class="required-badge">V5 必填</span></label><select data-campus="${index}" data-campus-field="city">${cityOptions(campus.city)}</select></div>
        <div class="field"><label>鄉鎮市區<span class="required-badge">V5 必填</span></label><select data-campus="${index}" data-campus-field="district">${districtOptions(campus.city, campus.district)}</select></div>
        ${campusField(index, "郵遞區號", "postalCode", campus.postalCode, true)}
        ${campusField(index, "地址", "address", campus.address, true)}
        ${campusField(index, "備註", "note", campus.note)}
        ${campusSelect(index, "是否可取得電號", "meterAvailable", campus.meterAvailable, ["是", "否"])}
        ${campus.meterAvailable === "是" ? campusField(index, "電號", "meterNumber", campus.meterNumber, false, "格式例如 02-11-2242-33-4") : campusSelect(index, "無法取得電號原因", "meterUnavailableReason", campus.meterUnavailableReason, ["", "分據點為承租戶，電表為他人所有，無法取得台電電號", "分據點用電量採自設電表，無台電電號", "分據點用電採用自設發電設施，無台電電號", "其他"])}
        ${campus.meterAvailable === "是" ? campusSelect(index, "是否為共用電表", "sharedMeter", campus.sharedMeter, ["否", "是"]) : ""}
        ${campusField(index, "電號備註", "meterNote", campus.meterNote)}
      </div>
      <div class="editor-section"><div class="card-heading"><h3>營運期間</h3><button type="button" class="secondary-button" data-add-period="${index}">新增期間</button></div>
      <div class="stack compact">${periods.map((period, periodIndex) => `<div class="form-grid">
        ${periodField(index, periodIndex, "營運起日", "startDate", period.startDate)}
        ${periodField(index, periodIndex, "營運訖日", "endDate", period.endDate)}
        ${periods.length > 1 ? `<button type="button" class="danger-button" data-remove-period="${index}:${periodIndex}">移除此期間</button>` : ""}
      </div>`).join("")}</div></div>
    </article>`;
  }).join("");
}

function campusField(index, label, name, value, required = false, hint = "") {
  return `<div class="field"><label>${escapeHtml(label)}${required ? '<span class="required-badge">V5 必填</span>' : ""}</label><input value="${escapeHtml(value)}" data-campus="${index}" data-campus-field="${name}">${hint ? `<span class="field-hint">${escapeHtml(hint)}</span>` : ""}</div>`;
}

function campusSelect(index, label, name, value, options) {
  return `<div class="field"><label>${escapeHtml(label)}</label><select data-campus="${index}" data-campus-field="${name}">${options.map((option) => `<option value="${escapeHtml(option)}"${selected(value, option)}>${escapeHtml(option || "請選擇")}</option>`).join("")}</select></div>`;
}

function periodField(campusIndex, periodIndex, label, name, value) {
  return `<div class="field"><label>${escapeHtml(label)}<span class="required-badge">V5 必填</span></label><input value="${escapeHtml(value)}" placeholder="114/1/1" data-campus="${campusIndex}" data-period="${periodIndex}" data-period-field="${name}"></div>`;
}

function renderExclusions() {
  const container = $("#exclusion-list");
  if (!project.exclusions.length) {
    container.innerHTML = '<p class="muted">目前沒有排除項目。</p>';
    return;
  }
  container.innerHTML = project.exclusions.map((item, index) => `<div class="card record-card">
    <div class="form-grid">
      ${exclusionSelect(index, "分據點", "campusId", item.campusId, project.campuses.map((campus) => ({ value: campus.id, label: `${campus.id} ${campus.name}` })))}
      ${exclusionField(index, "排放源名稱", "sourceName", item.sourceName)}
      ${exclusionField(index, "地址敘述", "address", item.address)}
      ${exclusionField(index, "排除原因", "reason", item.reason)}
    </div><div class="record-actions"><button type="button" data-delete-exclusion="${index}">刪除項目</button></div>
  </div>`).join("");
}

function exclusionField(index, label, name, value) {
  return `<div class="field"><label>${escapeHtml(label)}</label><input value="${escapeHtml(value)}" data-exclusion="${index}" data-exclusion-field="${name}"></div>`;
}

function exclusionSelect(index, label, name, value, options) {
  return `<div class="field"><label>${escapeHtml(label)}</label><select data-exclusion="${index}" data-exclusion-field="${name}">${options.map((item) => `<option value="${escapeHtml(item.value)}"${selected(value, item.value)}>${escapeHtml(item.label)}</option>`).join("")}</select></div>`;
}

function nextEquipmentId(type, campusId) {
  const prefixes = { "固定燃燒": "GS", "移動燃燒": "GV", "製程": "GM", "逸散": "GF", "外購電力": "GP" };
  const prefix = prefixes[type] || "GS";
  const digits = prefix === "GF" ? 4 : 2;
  const count = project.sources.filter((item) => item.campusId === campusId && item.equipmentId?.startsWith(prefix)).length + 1;
  return `${prefix}${String(count).padStart(digits, "0")}`;
}

function syncGasFactorStubs(source) {
  if (!source) return source;
  if (source.emissionType === "外購電力") {
    source.gasFactors = [{ gas: "CO2", factor: "", factorUnit: "", factorSource: "", factorKind: "國家排放係數", gwp: "" }];
    source.directIndirect = "間接";
    source.calculationMethod = "採用中央主管機關公告之溫室氣體排放係數";
    return source;
  }
  source.directIndirect = "直接";
  if (["固定燃燒", "移動燃燒"].includes(source.emissionType)) {
    const factors = officialData.emissionFactors.filter((item) => item.emissionType === source.emissionType && item.code === String(source.materialCode));
    if (factors.length) source.gasFactors = factors.slice(0, 3).map((item) => ({ gas: item.gas === "HFCS" ? "HFCs" : item.gas, factor: "", factorUnit: "", factorSource: "", factorKind: "國家排放係數", gwp: "" }));
  }
  if (source.emissionType === "逸散" && !(source.gasFactors || []).some((item) => item.factor !== "" && item.factor !== null && item.factor !== undefined && Number.isFinite(Number(item.factor)))) {
    const factor = officialData.emissionFactors.find((item) => item.emissionType === "逸散" && item.code === String(source.equipmentCode));
    if (factor) source.gasFactors = [{ gas: "HFCs", factor: factor.factor, factorUnit: factor.unit, factorSource: "", factorKind: "國家排放係數", gwp: "" }];
  }
  return source;
}

function activityUnitsForSource(source) {
  const combustionUnits = ["公噸", "公斤", "公秉", "公升", "千立方公尺", "立方公尺", "千度", "度", "人小時"];
  if (source.emissionType === "外購電力") return ["千度", "度"];
  if (source.emissionType !== "逸散") return combustionUnits;
  const category = source.category || "";
  if (category.includes("生活廢水") || category.includes("工業廢水")) return ["公噸(BOD)", "公斤(BOD)", "公噸(COD)", "公斤(COD)", "人年", "人天", "人小時"];
  if (category.includes("冷凍及空調")) return ["公噸/年", "公斤/年"];
  if (category.includes("固體廢棄物 (1.")) return ["公噸/年"];
  if (category.includes("固體廢棄物 (2.")) return ["吉克/年"];
  if (category.includes("源自石油") || category.includes("VOC")) return ["公噸", "公斤", "公秉", "公升", "千立方公尺", "立方公尺"];
  return ["公噸", "公斤", "公秉", "公升", "千立方公尺", "立方公尺", "人小時", "頭·年"];
}

function syncActivityUnit(source) {
  const units = activityUnitsForSource(source);
  if (!units.includes(source.activityUnit)) source.activityUnit = units[0];
  return source;
}

function renderSourceEditor() {
  const editor = $("#source-editor");
  if (!sourceDraft) {
    editor.hidden = true;
    editor.innerHTML = "";
    return;
  }
  editor.hidden = false;
  const s = sourceDraft;
  const presetOptions = [{ value: "", label: "請選擇官方大專校院範例" }, ...officialData.presets.map((item) => ({ value: item.id, label: `${item.emissionType}｜${item.label}` }))];
  const campusOptions = project.campuses.map((campus) => ({ value: campus.id, label: `${campus.id} ${campus.name}` }));
  const matchedFactors = calculateProject({ ...project, sources: [s] }, officialData).sources[0];
  editor.innerHTML = `<div class="card-heading"><div><h3>${editingSourceIndex >= 0 ? "修改排放源" : "新增排放源"}</h3><p>先選官方範例可自動帶入代碼、單位與係數規則。</p></div></div>
    <div class="form-grid">
      ${sourceSelect("官方範例", "preset", "", presetOptions, "source-preset")}
      ${sourceSelect("分據點", "campusId", s.campusId, campusOptions)}
      ${sourceSelect("排放型式", "emissionType", s.emissionType, officialData.options.emissionTypes)}
      ${sourceField("建築物／場所", "building", s.building, "例如 綜合教學大樓")}
      ${sourceField("設備編號", "equipmentId", s.equipmentId, "固定 GS、移動 GV、製程 GM、逸散 GF、外購 GP")}
      ${sourceSearch("設備代碼或名稱", "equipment", s.equipmentCode, s.equipmentName)}
      ${sourceField("所屬單位／部門", "department", s.department)}
      ${sourceField("詳細位置／樓層", "location", s.location)}
      ${sourceSelect("設備所有權", "ownership", s.ownership, officialData.options.ownership)}
      ${sourceField("設備數量", "quantity", s.quantity, "最多 6 位數", "number")}
      ${sourceSelect("今年度有無使用", "used", s.used, ["有", "無"])}
      ${sourceSearch("原（燃）物料代碼或名稱", "material", s.materialCode, s.materialName)}
      ${sourceSelect("是否屬生質燃料", "biomass", s.biomass, ["否", "是"])}
    </div>
    ${dynamicSourceFields(s, matchedFactors)}
    <div class="editor-section"><h3>活動數據</h3><div class="form-grid">
      ${sourceField("活動數據", "activityData", s.activityData, "至多小數點後 4 位", "number", "step=\"any\"")}
      ${sourceSelect("活動數據單位", "activityUnit", s.activityUnit, activityUnitsForSource(s))}
      ${sourceField("分配比率（%）", "allocationPercent", s.allocationPercent, "0 至 100", "number", "min=\"0\" max=\"100\" step=\"0.01\"")}
      ${sourceField("數據來源", "dataSource", s.dataSource, "例如 台電電費單、採購單據")}
      ${sourceField("保存單位", "preservationUnit", s.preservationUnit)}
      ${sourceSelect("量測頻率", "measurementFrequency", s.measurementFrequency, officialData.options.measurementFrequency)}
      ${sourceField("量測儀器", "instrument", s.instrument)}
      ${sourceField("備註", "note", s.note, "", "text", "", true)}
    </div></div>
    ${heatFields(s)}
    ${factorFields(s, matchedFactors)}
    ${detectionFields(s)}
    <div class="record-actions"><button type="button" class="primary-button" id="save-source">儲存排放源</button><button type="button" id="cancel-source">取消</button></div>`;
}

function sourceField(label, name, value, hint = "", type = "text", attrs = "", full = false) {
  return `<div class="field${full ? " full-width" : ""}"><label>${escapeHtml(label)}</label><input type="${type}" value="${escapeHtml(value)}" data-source-field="${name}" ${attrs}>${hint ? `<span class="field-hint">${escapeHtml(hint)}</span>` : ""}</div>`;
}

function sourceSelect(label, name, value, options, id = "") {
  return `<div class="field"><label>${escapeHtml(label)}</label><select ${id ? `id="${id}"` : ""} data-source-field="${name}">${options.map((option) => {
    const item = typeof option === "string" ? { value: option, label: option } : option;
    return `<option value="${escapeHtml(item.value)}"${selected(value, item.value)}>${escapeHtml(item.label || "請選擇")}</option>`;
  }).join("")}</select></div>`;
}

function sourceSearch(label, kind, itemCode, itemName) {
  return `<div class="field"><label>${escapeHtml(label)}</label><input value="${escapeHtml([itemCode, itemName].filter(Boolean).join(" "))}" data-code-search="${kind}" autocomplete="off"><div class="search-results" data-search-results="${kind}"></div></div>`;
}

function dynamicSourceFields(s) {
  if (s.emissionType === "外購電力") {
    return `<div class="editor-section"><h3>外購電力資料</h3><div class="form-grid">
      ${sourceSelect("電力類別", "category", s.category || "併網", ["併網", "離網"])}
      ${sourceSelect("電力來源", "energySource", s.energySource || "公用售電業(台電)", officialData.options.energySources)}
    </div></div>`;
  }
  if (s.emissionType === "逸散") {
    return `<div class="editor-section"><h3>逸散類別</h3><div class="form-grid">
      ${sourceSelect("逸散類別", "category", s.category, ["", ...officialData.options.fugitiveCategories])}
      ${sourceField("其他逸散類別說明", "otherCategory", s.otherCategory)}
      ${sourceSelect("甲烷類型", "methaneType", s.methaneType, ["非石化甲烷", "石化甲烷"])}
    </div></div>`;
  }
  if (s.emissionType === "製程") {
    return `<div class="editor-section"><h3>製程資料</h3><div class="form-grid">
      ${sourceSelect("製程類別", "category", s.category, ["", ...officialData.options.processCategories])}
      ${sourceField("其他製程類別說明", "otherCategory", s.otherCategory)}
      ${sourceField("製程排放去除率（%）", "removalRate", s.removalRate, "至多小數點後 2 位", "number", "min=\"0\" max=\"100\" step=\"0.01\"")}
      ${sourceSelect("甲烷類型", "methaneType", s.methaneType, ["非石化甲烷", "石化甲烷"])}
    </div></div>`;
  }
  return "";
}

function heatFields(s) {
  if (!["固定燃燒", "移動燃燒"].includes(s.emissionType)) return "";
  return `<div class="editor-section"><h3>低位熱值</h3><div class="form-grid">
    ${sourceSelect("熱值來源", "heatSource", s.heatSource, ["", ...officialData.options.heatSources])}
    ${sourceField("低位熱值", "heatValue", s.heatValue, "至多小數點後 10 位", "number", "step=\"any\"")}
    ${sourceField("低位熱值單位", "heatUnit", s.heatUnit, "例如 千卡/公升")}
    ${sourceField("熱值資料來源", "heatSourceDetail", s.heatSourceDetail)}
  </div></div>`;
}

function factorFields(s, result) {
  const isOfficialAuto = ["固定燃燒", "移動燃燒", "外購電力"].includes(s.emissionType);
  const factors = s.gasFactors || [];
  const rows = factors.map((item, index) => `<div class="form-grid">
    ${gasSelect(index, item.gas)}
    ${gasField(index, "排放係數", "factor", item.factor, isOfficialAuto ? "官方系統匯入時自動帶入，可留空" : "")}
    ${gasField(index, "係數單位", "factorUnit", item.factorUnit)}
    ${gasField(index, "係數來源", "factorSource", item.factorSource)}
    ${gasSelectField(index, "係數種類", "factorKind", item.factorKind || "國家排放係數", ["國家排放係數", "量測/質能平衡所得係數", "製程/設備經驗係數", "製程廠提供係數", "區域排放係數", "國際排放係數"])}
    ${!isOfficialAuto ? `<button type="button" class="danger-button" data-remove-gas="${index}">移除此氣體</button>` : ""}
  </div>`).join("");
  const status = result?.errors?.length ? `<div class="status-box is-warning"><strong>目前無法計算</strong><p>${escapeHtml(result.errors.join("；"))}</p></div>` : result ? `<div class="status-box is-success"><strong>試算 ${formatNumber(result.totalTons)} 公噸 CO₂e</strong><p>${escapeHtml(result.formulaSummary)}</p></div>` : "";
  return `<div class="editor-section"><div class="card-heading"><div><h3>排放係數與 GWP</h3><p>GWP 依官方 AR5 代碼自動配對，V5 欄位由系統匯入時自動帶入可留空。</p></div>${!isOfficialAuto ? '<button type="button" class="secondary-button" id="add-gas-factor">新增氣體</button>' : ""}</div>${rows || '<p class="muted">請先選擇可配對的官方代碼，或新增氣體係數。</p>'}${status}</div>`;
}

function gasSelect(index, value) {
  return gasSelectField(index, "溫室氣體", "gas", value, ["CO2", "CH4", "N2O", "HFCs", "PFCs", "SF6", "NF3"]);
}

function gasSelectField(index, label, name, value, options) {
  return `<div class="field"><label>${escapeHtml(label)}</label><select data-gas-index="${index}" data-gas-field="${name}">${options.map((option) => `<option value="${escapeHtml(option)}"${selected(value, option)}>${escapeHtml(option)}</option>`).join("")}</select></div>`;
}

function gasField(index, label, name, value, hint = "") {
  return `<div class="field"><label>${escapeHtml(label)}</label><input value="${escapeHtml(value)}" data-gas-index="${index}" data-gas-field="${name}">${hint ? `<span class="field-hint">${escapeHtml(hint)}</span>` : ""}</div>`;
}

function detectionFields(s) {
  if (!String(s.heatSource || "").includes("自訂(檢測)")) return "";
  const d = s.detection || {};
  const detectionField = (label, name, value) => `<div class="field"><label>${escapeHtml(label)}</label><input value="${escapeHtml(value)}" data-detection-field="${name}"></div>`;
  return `<div class="editor-section"><h3>表 4 檢測方法及日期</h3><div class="form-grid">
    ${detectionField("實驗室或檢測機構", "labName", d.labName)}${detectionField("認證資格", "qualification", d.qualification)}
    ${detectionField("低位熱值／碳含量", "parameterType", d.parameterType || "低位熱值")}${detectionField("參數數值", "parameterValue", d.parameterValue || s.heatValue)}
    ${detectionField("參數單位", "parameterUnit", d.parameterUnit || s.heatUnit)}${detectionField("檢測方法", "method", d.method)}
    ${detectionField("檢測方法編號", "methodCode", d.methodCode)}${detectionField("檢測日期起日", "startDate", d.startDate)}
    ${detectionField("檢測日期訖日", "endDate", d.endDate)}${detectionField("檢測頻率", "frequency", d.frequency)}
    ${detectionField("檢測頻率單位", "frequencyUnit", d.frequencyUnit)}
  </div></div>`;
}

function renderSources() {
  $("#source-count").textContent = `${project.sources.length} 筆`;
  const container = $("#source-list");
  if (!project.sources.length) {
    container.innerHTML = '<div class="empty-state">尚未新增排放源。建議先從官方範例開始。</div>';
    return;
  }
  const results = calculateProject(project, officialData).sources;
  container.innerHTML = project.sources.map((source, index) => {
    const result = results[index];
    return `<article class="card record-card"><div class="card-heading"><div><span class="pill">${escapeHtml(result.scope)}</span><h3>${escapeHtml(source.equipmentId)} ${escapeHtml(source.equipmentName)}</h3><p class="meta">${escapeHtml(source.campusId)} · ${escapeHtml(source.building || "未填建築物")} · ${escapeHtml(source.emissionType)} · ${escapeHtml(source.materialName)}</p></div><strong>${result.errors.length ? "待檢核" : `${formatNumber(result.totalTons)} tCO₂e`}</strong></div>
      <div class="record-actions"><button type="button" data-edit-source="${index}">修改</button><button type="button" data-copy-source="${index}">複製</button><button type="button" data-delete-source="${index}">刪除</button></div></article>`;
  }).join("");
}

function renderValidationAndCalculations() {
  const validation = validateProject(project, officialData);
  const issues = validation.issues;
  $("#validation-summary").innerHTML = `<div class="status-box ${validation.errorCount ? "is-error" : validation.warningCount ? "is-warning" : "is-success"}"><strong>${validation.errorCount ? `${validation.errorCount} 項錯誤、${validation.warningCount} 項提醒` : validation.warningCount ? `${validation.warningCount} 項提醒` : "資料檢核通過"}</strong>${issues.length ? `<ul class="issue-list">${issues.slice(0, 20).map((item) => `<li>${escapeHtml(item.area)}：${escapeHtml(item.message)}</li>`).join("")}</ul>${issues.length > 20 ? `<p>另有 ${issues.length - 20} 項未顯示。</p>` : ""}` : "<p>目前沒有發現缺漏或不合理資料。</p>"}</div>`;
  const container = $("#calculation-list");
  if (!validation.results.sources.length) {
    container.innerHTML = '<div class="empty-state">新增排放源後會在這裡顯示完整計算過程。</div>';
    return;
  }
  container.innerHTML = validation.results.sources.map((source) => `<article class="card"><div class="card-heading"><div><span class="pill">${escapeHtml(source.scope)}</span><h3>${escapeHtml(source.equipmentId)} ${escapeHtml(source.equipmentName)}</h3><p class="meta">${escapeHtml(source.materialCode)} ${escapeHtml(source.materialName)}</p></div><strong>${source.errors.length ? "無法計算" : `${formatNumber(source.totalTons)} tCO₂e`}</strong></div>
    ${source.errors.length ? `<div class="status-box is-error"><p>${escapeHtml(source.errors.join("；"))}</p></div>` : `<div class="calculation-grid">${source.gasResults.map((item) => `<div class="calculation-item"><small>${escapeHtml(item.gas)} · GWP ${formatNumber(item.gwp, 2)}</small><strong>${formatNumber(item.co2eTons)} tCO₂e</strong><small>係數 ${formatNumber(item.factor, 10)} ${escapeHtml(item.factorUnit)}</small></div>`).join("")}</div><div class="formula-box"><strong>計算式</strong><br>${escapeHtml(source.formulaSummary)}<br><span class="muted">來源：${escapeHtml(source.factorSourceSummary || "環境部公告及官方參考檔")}</span></div>`}
  </article>`).join("");
}

function renderResults() {
  const results = calculateProject(project, officialData);
  const typeEntries = Object.entries(results.byType).filter(([, value]) => value > 0);
  const colors = ["#1f624d", "#5c8f78", "#95b6a6", "#d1dfd8", "#324d43"];
  let cursor = 0;
  const gradients = typeEntries.map(([, value], index) => {
    const start = results.total ? cursor / results.total * 360 : 0;
    cursor += value;
    const end = results.total ? cursor / results.total * 360 : 0;
    return `${colors[index % colors.length]} ${start}deg ${end}deg`;
  });
  const buildingMax = Math.max(0, ...Object.values(results.byBuilding));
  $("#result-summary").innerHTML = `<div class="metrics-grid">
    <div class="metric-card"><small>Scope 1</small><strong>${formatNumber(results.scope1)} tCO₂e</strong></div>
    <div class="metric-card"><small>Scope 2</small><strong>${formatNumber(results.scope2)} tCO₂e</strong></div>
    <div class="metric-card"><small>總排放量</small><strong>${formatNumber(results.total)} tCO₂e</strong></div>
  </div>
  <div class="result-grid" style="margin-top:1rem">
    <div class="card chart-card"><h3>排放源占比</h3>${typeEntries.length ? `<div class="donut-layout"><div class="donut" data-total="${formatNumber(results.total)}\ntCO₂e" style="background:conic-gradient(${gradients.join(",")})"></div><div class="legend">${typeEntries.map(([key, value], index) => `<div class="legend-row"><span class="legend-label" style="--legend-color:${colors[index % colors.length]}">${escapeHtml(key)}</span><strong>${formatNumber(value)} (${formatNumber(value / results.total * 100, 1)}%)</strong></div>`).join("")}</div></div>` : '<p class="muted">尚無可計算資料。</p>'}</div>
    <div class="card chart-card"><h3>各建築物排放量</h3><div class="bar-list">${Object.entries(results.byBuilding).sort((a, b) => b[1] - a[1]).map(([key, value]) => `<div class="bar-row"><div class="bar-label"><span>${escapeHtml(key)}</span><strong>${formatNumber(value)} tCO₂e</strong></div><div class="bar-track"><div class="bar-fill" style="width:${buildingMax ? value / buildingMax * 100 : 0}%"></div></div></div>`).join("") || '<p class="muted">尚無建築物資料。</p>'}</div></div>
  </div>
  <div class="card"><h3>完整盤查紀錄</h3><div class="stack compact">${results.sources.map((source) => `<div><strong>${escapeHtml(source.campusId)} · ${escapeHtml(source.equipmentId)} ${escapeHtml(source.equipmentName)}</strong><br><span class="muted">${escapeHtml(source.emissionType)}／${escapeHtml(source.materialName)}／${formatNumber(source.totalTons)} tCO₂e</span></div>`).join("") || '<p class="muted">尚無紀錄。</p>'}</div></div>`;
}

function renderExportReadiness() {
  const validation = validateProject(project, officialData);
  $("#export-readiness").innerHTML = `<div class="status-box ${validation.errorCount ? "is-error" : "is-success"}"><strong>${validation.errorCount ? `V5 匯出前尚有 ${validation.errorCount} 項錯誤` : "可以匯出"}</strong><p>${validation.errorCount ? "請回到「計算檢核」補齊必填資料；JSON 備份、CSV 與教學清冊仍可下載。" : "學生姓名、學號及組別不會寫入官方 V5 Excel。"}</p></div>`;
  $("#export-v5").disabled = validation.errorCount > 0;
}

function renderAll() {
  renderBasic();
  renderCampuses();
  renderExclusions();
  renderSourceEditor();
  renderSources();
  renderValidationAndCalculations();
  renderResults();
  renderExportReadiness();
  updateStepUI();
}

function updateStepUI() {
  $$(".step-panel").forEach((panel) => panel.classList.toggle("is-active", Number(panel.dataset.panel) === currentStep));
  $$(".step-button").forEach((button) => button.classList.toggle("is-active", Number(button.dataset.step) === currentStep));
  $("#previous-step").disabled = currentStep === 1;
  $("#next-step").hidden = currentStep === 6;
}

function goToStep(step) {
  currentStep = Math.min(6, Math.max(1, step));
  if ([4, 5, 6].includes(currentStep)) {
    renderValidationAndCalculations();
    renderResults();
    renderExportReadiness();
  }
  updateStepUI();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderCodeResults(kind, query) {
  const target = $(`[data-search-results="${kind}"]`);
  if (!target) return;
  const source = kind === "equipment" ? officialData.equipmentCodes : officialData.materialCodes;
  const normalized = query.trim().toLowerCase();
  if (normalized.length < 2) {
    target.innerHTML = "";
    return;
  }
  const matches = source.filter((item) => `${item.code} ${item.name}`.toLowerCase().includes(normalized)).slice(0, 10);
  target.innerHTML = matches.map((item) => `<button type="button" data-select-code="${kind}" data-code="${escapeHtml(item.code)}" data-name="${escapeHtml(item.name)}"><strong>${escapeHtml(item.code)}</strong> ${escapeHtml(item.name)}</button>`).join("");
}

function projectForV5() {
  const clone = structuredClone(project);
  clone.sources = clone.sources.map((source) => syncGasFactorStubs(source));
  return clone;
}

function csvCell(value) {
  const text = String(value ?? "");
  const safeText = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

function exportCsv() {
  const headers = ["分據點", "建築物", "設備編號", "設備代碼", "設備名稱", "排放型式", "原燃物料代碼", "原燃物料名稱", "活動數據", "活動數據單位", "分配比率%", "數據來源", "保存單位"];
  const rows = project.sources.map((s) => [s.campusId, s.building, s.equipmentId, s.equipmentCode, s.equipmentName, s.emissionType, s.materialCode, s.materialName, s.activityData, s.activityUnit, s.allocationPercent, s.dataSource, s.preservationUnit]);
  const content = "\ufeff" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  downloadBlob(new Blob([content], { type: "text/csv;charset=utf-8" }), `${safeFilename(project.basic.schoolName)}_${project.basic.inventoryYear}年度_原始活動數據.csv`);
}

function bindEvents() {
  document.addEventListener("input", (event) => {
    const basic = event.target.dataset.basic;
    if (basic) {
      project.basic[basic] = event.target.value;
      scheduleSave();
      return;
    }
    if (event.target.dataset.codeSearch) {
      renderCodeResults(event.target.dataset.codeSearch, event.target.value);
      return;
    }
    if (sourceDraft && event.target.dataset.sourceField) {
      sourceDraft[event.target.dataset.sourceField] = event.target.value;
      return;
    }
    if (sourceDraft && event.target.dataset.gasIndex !== undefined) {
      const index = Number(event.target.dataset.gasIndex);
      sourceDraft.gasFactors[index][event.target.dataset.gasField] = event.target.value;
      return;
    }
    if (sourceDraft && event.target.dataset.detectionField) {
      sourceDraft.detection ||= {};
      sourceDraft.detection[event.target.dataset.detectionField] = event.target.value;
      return;
    }
    if (event.target.dataset.campus !== undefined && event.target.dataset.campusField) {
      project.campuses[Number(event.target.dataset.campus)][event.target.dataset.campusField] = event.target.value;
      scheduleSave();
      return;
    }
    if (event.target.dataset.period !== undefined) {
      project.campuses[Number(event.target.dataset.campus)].operatingPeriods[Number(event.target.dataset.period)][event.target.dataset.periodField] = event.target.value;
      scheduleSave();
      return;
    }
    if (event.target.dataset.exclusion !== undefined) {
      project.exclusions[Number(event.target.dataset.exclusion)][event.target.dataset.exclusionField] = event.target.value;
      scheduleSave();
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target.dataset.basic) {
      project.basic[event.target.dataset.basic] = event.target.value;
      if (["registrationType", "verified"].includes(event.target.dataset.basic)) renderBasic();
      if (event.target.dataset.basic === "inventoryYear") renderCampuses();
      scheduleSave();
    }
    if (event.target.dataset.campus !== undefined && event.target.dataset.campusField) {
      const campus = project.campuses[Number(event.target.dataset.campus)];
      campus[event.target.dataset.campusField] = event.target.value;
      if (event.target.dataset.campusField === "city") {
        campus.district = "";
        campus.postalCode = "";
        renderCampuses();
      } else if (event.target.dataset.campusField === "district") {
        campus.postalCode = officialData.postalCodes.find((item) => item.city === campus.city && item.district === campus.district)?.postalCode || "";
        renderCampuses();
      } else if (event.target.dataset.campusField === "meterAvailable") renderCampuses();
      scheduleSave();
    }
    if (sourceDraft && event.target.dataset.sourceField) {
      const name = event.target.dataset.sourceField;
      sourceDraft[name] = event.target.value;
      if (name === "preset" && event.target.value) {
        const preset = officialData.presets.find((item) => item.id === event.target.value);
        sourceDraft = applyPreset(sourceDraft, preset, officialData);
        syncActivityUnit(sourceDraft);
        sourceDraft.equipmentId = nextEquipmentId(sourceDraft.emissionType, sourceDraft.campusId);
        renderSourceEditor();
      } else if (["emissionType", "campusId"].includes(name)) {
        sourceDraft.equipmentId = nextEquipmentId(sourceDraft.emissionType, sourceDraft.campusId);
        syncGasFactorStubs(sourceDraft);
        syncActivityUnit(sourceDraft);
        renderSourceEditor();
      } else if (["heatSource", "category", "energySource"].includes(name)) {
        if (name === "category") syncActivityUnit(sourceDraft);
        renderSourceEditor();
      }
    }
  });

  document.addEventListener("click", async (event) => {
    const stepButton = event.target.closest("[data-step]");
    if (stepButton) return goToStep(Number(stepButton.dataset.step));
    if (event.target.id === "previous-step") return goToStep(currentStep - 1);
    if (event.target.id === "next-step") return goToStep(currentStep + 1);
    if (event.target.id === "add-campus") {
      project.campuses.push(defaultCampus(project.campuses.length, project.basic.inventoryYear));
      renderCampuses(); scheduleSave(); return;
    }
    if (event.target.dataset.deleteCampus !== undefined) {
      project.campuses.splice(Number(event.target.dataset.deleteCampus), 1); renderCampuses(); renderSources(); scheduleSave(); return;
    }
    if (event.target.dataset.addPeriod !== undefined) {
      project.campuses[Number(event.target.dataset.addPeriod)].operatingPeriods.push({ startDate: "", endDate: "" }); renderCampuses(); scheduleSave(); return;
    }
    if (event.target.dataset.removePeriod) {
      const [campusIndex, periodIndex] = event.target.dataset.removePeriod.split(":").map(Number);
      project.campuses[campusIndex].operatingPeriods.splice(periodIndex, 1); renderCampuses(); scheduleSave(); return;
    }
    if (event.target.id === "add-exclusion") {
      project.exclusions.push({ campusId: project.campuses[0]?.id || "", sourceName: "", address: "", reason: "" }); renderExclusions(); scheduleSave(); return;
    }
    if (event.target.dataset.deleteExclusion !== undefined) {
      project.exclusions.splice(Number(event.target.dataset.deleteExclusion), 1); renderExclusions(); scheduleSave(); return;
    }
    if (event.target.id === "add-source") {
      sourceDraft = defaultSource(project); sourceDraft.equipmentId = nextEquipmentId(sourceDraft.emissionType, sourceDraft.campusId); editingSourceIndex = -1; renderSourceEditor(); $("#source-editor").scrollIntoView({ behavior: "smooth" }); return;
    }
    if (event.target.dataset.editSource !== undefined) {
      editingSourceIndex = Number(event.target.dataset.editSource); sourceDraft = structuredClone(project.sources[editingSourceIndex]); renderSourceEditor(); $("#source-editor").scrollIntoView({ behavior: "smooth" }); return;
    }
    if (event.target.dataset.copySource !== undefined) {
      const original = structuredClone(project.sources[Number(event.target.dataset.copySource)]); original.uid = uid("source"); original.equipmentId = nextEquipmentId(original.emissionType, original.campusId); project.sources.push(original); renderSources(); scheduleSave(); toast("已複製排放源"); return;
    }
    if (event.target.dataset.deleteSource !== undefined) {
      project.sources.splice(Number(event.target.dataset.deleteSource), 1); renderSources(); scheduleSave(); return;
    }
    const selectedCode = event.target.closest("[data-select-code]");
    if (selectedCode) {
      const kind = selectedCode.dataset.selectCode;
      sourceDraft[`${kind}Code`] = selectedCode.dataset.code;
      sourceDraft[`${kind}Name`] = selectedCode.dataset.name;
      syncGasFactorStubs(sourceDraft);
      renderSourceEditor(); return;
    }
    if (event.target.id === "add-gas-factor") {
      sourceDraft.gasFactors ||= []; sourceDraft.gasFactors.push({ gas: "CO2", factor: "", factorUnit: "公噸/公噸", factorSource: "", factorKind: "量測/質能平衡所得係數", gwp: "" }); renderSourceEditor(); return;
    }
    if (event.target.dataset.removeGas !== undefined) {
      sourceDraft.gasFactors.splice(Number(event.target.dataset.removeGas), 1); renderSourceEditor(); return;
    }
    if (event.target.id === "save-source") {
      syncGasFactorStubs(sourceDraft);
      if (editingSourceIndex >= 0) project.sources[editingSourceIndex] = sourceDraft;
      else project.sources.push(sourceDraft);
      sourceDraft = null; editingSourceIndex = -1; renderSourceEditor(); renderSources(); scheduleSave(); toast("已儲存排放源"); return;
    }
    if (event.target.id === "cancel-source") { sourceDraft = null; editingSourceIndex = -1; renderSourceEditor(); return; }
    if (event.target.id === "export-v5") {
      try {
        const validation = validateProject(project, officialData);
        if (validation.errorCount) {
          toast(`尚有 ${validation.errorCount} 項錯誤，請先完成檢核`);
          return;
        }
        const blob = await exportV5(projectForV5(), officialData, TEMPLATE_URL);
        downloadBlob(blob, `${safeFilename(project.basic.schoolName)}_${project.basic.inventoryYear}年度_環境部V5匯入表.xlsx`);
        toast("V5 Excel 已產生");
      } catch (error) { toast(`匯出失敗：${error.message}`); }
      return;
    }
    if (event.target.id === "export-inventory") {
      const results = calculateProject(project, officialData);
      downloadBlob(exportInventory(project, results), `${safeFilename(project.basic.schoolName)}_${project.basic.inventoryYear}年度_溫室氣體排放量清冊.xlsx`); return;
    }
    if (event.target.id === "export-csv") return exportCsv();
    if (event.target.id === "export-json") {
      downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), `${safeFilename(project.basic.schoolName)}_${project.basic.inventoryYear}年度_盤查專案備份.json`); return;
    }
  });

  $("#import-json").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      project = normalizeProject(JSON.parse(await file.text()));
      sourceDraft = null;
      saveProject();
      renderAll();
      toast("專案已還原");
    } catch (error) { toast(`無法匯入：${error.message}`); }
    event.target.value = "";
  });
}

async function init() {
  try {
    const response = await fetch(DATA_URL);
    if (!response.ok) throw new Error(`官方資料載入失敗（HTTP ${response.status}）`);
    officialData = await response.json();
    const saved = localStorage.getItem(STORAGE_KEY);
    project = normalizeProject(saved ? JSON.parse(saved) : defaultProject());
    if (!project.campuses.length) project.campuses.push(defaultCampus(0, project.basic.inventoryYear));
    $("#loading").hidden = true;
    bindEvents();
    renderAll();
    saveProject();
  } catch (error) {
    $("#loading").textContent = `無法啟動：${error.message}`;
  }
}

init();

export const STORAGE_KEY = "campus-ghg-inventory-v5";

export function uid(prefix = "item") {
  if (globalThis.crypto?.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function defaultProject() {
  return {
    schemaVersion: 5,
    updatedAt: new Date().toISOString(),
    basic: {
      schoolName: "",
      inventoryYear: "114",
      responsibleUnit: "",
      studentName: "",
      studentId: "",
      group: "",
      controlNumber: "",
      taxId: "",
      schoolCode: "",
      principalName: "",
      contactName: "",
      contactPhone: "",
      contactEmail: "",
      fax: "",
      registrationType: "依法盤查登錄",
      regulatedIndustryCode: "RIC0004",
      regulatedConditionCode: "RIT0001",
      verified: "否",
      verificationBodyCode: "",
      verificationBodyName: "",
      note: "",
    },
    campuses: [],
    exclusions: [],
    sources: [],
  };
}

export function defaultCampus(index = 0, year = "114") {
  return {
    uid: uid("campus"),
    id: `D${String(index + 1).padStart(5, "0")}`,
    name: index === 0 ? "校本部" : "",
    type: index === 0 ? "校本部" : "分校",
    taxId: "",
    city: "",
    district: "",
    postalCode: "",
    address: "",
    note: "",
    meterAvailable: "是",
    meterNumber: "",
    meterUnavailableReason: "",
    meterNote: "",
    sharedMeter: "否",
    operatingPeriods: [{ startDate: `${year}/1/1`, endDate: `${year}/12/31` }],
  };
}

export function defaultSource(project) {
  const campus = project.campuses[0];
  return {
    uid: uid("source"),
    campusId: campus?.id || "",
    building: "",
    equipmentId: "",
    equipmentCode: "",
    equipmentName: "",
    department: project.basic.responsibleUnit || "",
    location: "",
    ownership: "自有設備",
    quantity: 1,
    used: "有",
    materialCode: "",
    materialName: "",
    biomass: "否",
    directIndirect: "直接",
    emissionType: "固定燃燒",
    category: "",
    otherCategory: "",
    removalRate: "",
    energySource: "",
    note: "",
    activityData: "",
    activityUnit: "公升",
    allocationPercent: 100,
    dataSource: "",
    preservationUnit: project.basic.responsibleUnit || "",
    measurementFrequency: "定期(間歇)量測/財務單據(非推估值)",
    instrument: "",
    heatSource: "",
    heatValue: "",
    heatUnit: "",
    carbonContent: "",
    heatSourceDetail: "",
    calculationMethod: "採用中央主管機關公告之溫室氣體排放係數",
    methaneType: "非石化甲烷",
    gasFactors: [],
    detection: {},
  };
}

export function normalizeProject(value) {
  const base = defaultProject();
  if (!value || typeof value !== "object") return base;
  return {
    ...base,
    ...value,
    basic: { ...base.basic, ...(value.basic || {}) },
    campuses: Array.isArray(value.campuses) ? value.campuses : [],
    exclusions: Array.isArray(value.exclusions) ? value.exclusions : [],
    sources: Array.isArray(value.sources) ? value.sources : [],
  };
}

function numeric(value) {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round(value, digits = 10) {
  return Number(Number(value).toFixed(digits));
}

function normalizedGas(gas) {
  const value = String(gas || "").toUpperCase();
  if (value === "HFCS") return "HFCs";
  if (value === "PFCS") return "PFCs";
  if (value === "CO2") return "CO2";
  if (value === "CH4") return "CH4";
  if (value === "N2O") return "N2O";
  if (value === "SF6") return "SF6";
  if (value === "NF3") return "NF3";
  return gas;
}

function officialGwp(source, gas, factor, data) {
  const direct = numeric(factor.gwp);
  if (direct !== null) return direct;
  const normalized = normalizedGas(gas);
  if (normalized === "CO2") return 1;
  if (normalized === "CH4") return source.methaneType === "石化甲烷" ? 30 : 28;
  if (normalized === "N2O") return 265;
  if (normalized === "SF6") return 23500;
  if (normalized === "NF3") return 16100;
  if (["HFCs", "PFCs"].includes(normalized)) {
    const match = data.gwpCodes.find((item) => item.code === String(source.materialCode));
    const value = numeric(match?.gwp);
    if (value !== null) return value;
  }
  return null;
}

function activityInHeatDenominator(activity, activityUnit, heatUnit) {
  const denominator = String(heatUnit || "").split("/").pop();
  const conversions = {
    "公斤|公斤": 1,
    "公噸|公斤": 1000,
    "公升|公升": 1,
    "公秉|公升": 1000,
    "立方公尺|立方公尺": 1,
    "千立方公尺|立方公尺": 1000,
    "公秉|公秉": 1,
    "兆焦耳|兆焦耳": 1,
    "吉焦耳|兆焦耳": 1000,
  };
  const multiplier = conversions[`${activityUnit}|${denominator}`];
  return multiplier ? activity * multiplier : null;
}

function sourceFactors(source, data, inventoryYear) {
  if (source.emissionType === "外購電力") {
    if (source.materialCode === "GG3502" || source.energySource === "再生能源自發自用") {
      return [{ gas: "CO2", factor: 0, factorUnit: "公斤CO2/度", factorKind: "國家排放係數", factorSource: "官方再生能源電力係數" }];
    }
    const yearMatch = data.electricityFactors.find((item) => item.year === Number(inventoryYear));
    if (yearMatch) {
      return [{ gas: "CO2", factor: yearMatch.factor, factorUnit: yearMatch.unit, factorKind: "國家排放係數", factorSource: `官方參考檔民國 ${yearMatch.year} 年電力排碳係數`, sourceNote: yearMatch.note }];
    }
  }

  const custom = (source.gasFactors || []).filter((item) => item.gas && numeric(item.factor) !== null);
  if (custom.length) return custom;

  const matches = data.emissionFactors.filter((item) => {
    if (item.emissionType !== source.emissionType) return false;
    if (source.emissionType === "逸散") return item.code === String(source.equipmentCode);
    return item.code === String(source.materialCode);
  });
  return matches.map((item) => ({
    gas: normalizedGas(item.gas),
    factor: item.factor,
    factorUnit: item.unit,
    factorSource: item.source || "官方排放係數",
    factorKind: "國家排放係數",
    sourceNote: item.note,
  }));
}

function allocationMultiplier(source) {
  const allocation = numeric(source.allocationPercent);
  return allocation === null ? 1 : allocation / 100;
}

function removalMultiplier(source) {
  const removal = numeric(source.removalRate);
  return removal === null ? 1 : 1 - (removal / 100);
}

export function calculateSource(source, data, inventoryYear) {
  const output = {
    ...source,
    scope: data.fixedValues.scopeByType[source.emissionType] || "",
    totalTons: 0,
    gasResults: [],
    errors: [],
    warnings: [],
    formulaSummary: "",
    factorSourceSummary: "",
  };
  if (source.used === "無") {
    output.formulaSummary = "本年度未使用，排放量為 0。";
    return output;
  }
  const activity = numeric(source.activityData);
  if (activity === null || activity < 0) output.errors.push("活動數據必須為 0 以上的數值");
  const allocation = numeric(source.allocationPercent);
  if (allocation === null || allocation < 0 || allocation > 100) output.errors.push("活動數據分配比率須介於 0% 至 100%");
  const removal = numeric(source.removalRate);
  if (source.emissionType === "製程" && removal !== null && (removal < 0 || removal > 100)) output.errors.push("製程排放去除率須介於 0% 至 100%");
  const factors = sourceFactors(source, data, inventoryYear);
  if (!factors.length) output.errors.push("找不到相符的官方排放係數，請選用官方範例或補齊係數");
  if (output.errors.length) return output;

  if (["固定燃燒", "移動燃燒"].includes(source.emissionType)) {
    const heatValue = numeric(source.heatValue);
    if (heatValue === null || heatValue <= 0) output.errors.push("固定或移動燃燒需填寫低位熱值");
    const heatActivity = activityInHeatDenominator(activity, source.activityUnit, source.heatUnit);
    if (heatActivity === null) output.errors.push(`活動數據單位「${source.activityUnit}」與熱值單位「${source.heatUnit}」不相容`);
    if (output.errors.length) return output;
    for (const factor of factors) {
      const gwp = officialGwp(source, factor.gas, factor, data);
      if (gwp === null) {
        output.errors.push(`${factor.gas} 缺少可用的 AR5 GWP`);
        continue;
      }
      // Mirror the official V3 workbook: round the combined factor to 10 decimals,
      // then the gas mass and CO2e to 4 decimals in sequence.
      const combinedFactor = round(heatValue * 4.1868e-9 * Number(factor.factor), 10);
      const gasTons = round(round(heatActivity, 4) * round(allocationMultiplier(source), 4) * combinedFactor / 1000, 4);
      output.gasResults.push({ gas: normalizedGas(factor.gas), factor: factor.factor, factorUnit: factor.factorUnit, gwp, gasTons, co2eTons: round(gasTons * gwp, 4), source: factor.factorSource });
    }
    output.formulaSummary = `活動數據 × 低位熱值 × 4.1868×10⁻⁹ TJ/kcal × 排放係數 × GWP × 分配比率`;
  } else if (source.emissionType === "外購電力") {
    const kwh = source.activityUnit === "千度" ? activity * 1000 : source.activityUnit === "度" ? activity : null;
    if (kwh === null) output.errors.push("外購電力活動數據單位必須為千度或度");
    if (!output.errors.length) {
      const factor = factors[0];
      const co2e = round(round(kwh, 4) * round(allocationMultiplier(source), 4) * Number(factor.factor) / 1000, 4);
      output.gasResults.push({ gas: "CO2", factor: factor.factor, factorUnit: factor.factorUnit, gwp: 1, gasTons: co2e, co2eTons: co2e, source: factor.factorSource });
      output.formulaSummary = `用電量（度） × ${factor.factor} kgCO₂e/度 ÷ 1,000 × 分配比率`;
      if (factor.sourceNote) output.warnings.push(factor.sourceNote);
    }
  } else {
    for (const factor of factors) {
      const gwp = officialGwp(source, factor.gas, factor, data);
      const conversion = data.unitConversions.find((item) => item.activityUnit === source.activityUnit && item.factorUnit === factor.factorUnit);
      if (gwp === null) {
        output.errors.push(`${factor.gas} 缺少可用的 AR5 GWP`);
        continue;
      }
      if (!conversion) {
        output.errors.push(`官方單位轉換表沒有「${source.activityUnit} × ${factor.factorUnit}」組合`);
        continue;
      }
      const gasTons = round(round(activity, 4) * round(allocationMultiplier(source), 4) * round(Number(factor.factor), 10) * Number(conversion.multiplier) * round(removalMultiplier(source), 4), 4);
      output.gasResults.push({ gas: normalizedGas(factor.gas), factor: factor.factor, factorUnit: factor.factorUnit, gwp, gasTons, co2eTons: round(gasTons * gwp, 4), source: factor.factorSource });
    }
    output.formulaSummary = `活動數據 × 排放係數 × 官方單位轉換因子 × GWP × 分配比率${numeric(source.removalRate) ? " ×（1－去除率）" : ""}`;
  }

  output.totalTons = round(output.gasResults.reduce((sum, item) => sum + item.co2eTons, 0), 4);
  output.factorSourceSummary = [...new Set(output.gasResults.map((item) => item.source).filter(Boolean))].join("；");
  return output;
}

export function calculateProject(project, data) {
  const sources = project.sources.map((source) => calculateSource(source, data, project.basic.inventoryYear));
  const validSources = sources.filter((source) => !source.errors.length);
  const scope1 = validSources.filter((source) => source.scope === "Scope 1").reduce((sum, source) => sum + source.totalTons, 0);
  const scope2 = validSources.filter((source) => source.scope === "Scope 2").reduce((sum, source) => sum + source.totalTons, 0);
  const byType = {};
  const byBuilding = {};
  for (const source of validSources) {
    byType[source.emissionType] = (byType[source.emissionType] || 0) + source.totalTons;
    const key = source.building || source.campusId || "未填建築物";
    byBuilding[key] = (byBuilding[key] || 0) + source.totalTons;
  }
  return { sources, scope1: round(scope1, 4), scope2: round(scope2, 4), total: round(scope1 + scope2, 4), byType, byBuilding };
}

export function validateProject(project, data) {
  const issues = [];
  const requiredBasic = [
    ["schoolName", "學校名稱"], ["inventoryYear", "盤查年度"], ["controlNumber", "管制編號"],
    ["taxId", "統一編號"], ["schoolCode", "學校代碼"], ["principalName", "負責人姓名"],
    ["contactName", "聯絡人姓名"], ["contactPhone", "聯絡電話"], ["contactEmail", "電子信箱"],
  ];
  for (const [field, label] of requiredBasic) {
    if (!String(project.basic[field] || "").trim()) issues.push({ level: "error", area: "基本資料", message: `缺少 ${label}` });
  }
  if (project.basic.controlNumber && !/^[A-Za-z0-9]{8}$/.test(project.basic.controlNumber)) issues.push({ level: "error", area: "基本資料", message: "管制編號應為 8 碼" });
  if (project.basic.taxId && !/^\d{8}$/.test(project.basic.taxId)) issues.push({ level: "error", area: "基本資料", message: "統一編號應為 8 碼數字" });
  if (project.basic.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(project.basic.contactEmail)) issues.push({ level: "error", area: "基本資料", message: "電子信箱格式不正確" });
  if (project.basic.registrationType === "依法盤查登錄") {
    if (!project.basic.regulatedIndustryCode) issues.push({ level: "error", area: "基本資料", message: "依法盤查登錄需填寫納管行業別" });
    if (!project.basic.regulatedConditionCode) issues.push({ level: "error", area: "基本資料", message: "依法盤查登錄需填寫納管條件" });
  }
  if (project.basic.verified === "是") {
    if (!project.basic.verificationBodyCode) issues.push({ level: "error", area: "基本資料", message: "已查驗或確信時需填寫機構代碼" });
    if (!project.basic.verificationBodyName) issues.push({ level: "error", area: "基本資料", message: "已查驗或確信時需填寫機構名稱" });
  }
  if (!project.campuses.length) issues.push({ level: "error", area: "盤查邊界", message: "至少需要一個分據點" });
  const campusIds = new Set();
  for (const campus of project.campuses) {
    if (!/^D\d{5}$/.test(campus.id || "")) issues.push({ level: "error", area: "盤查邊界", message: `${campus.name || "未命名分據點"} 的分據點編號需為 D 加 5 碼數字` });
    if (campusIds.has(campus.id)) issues.push({ level: "error", area: "盤查邊界", message: `分據點編號重複：${campus.id}` });
    campusIds.add(campus.id);
    for (const field of ["name", "city", "district", "postalCode", "address"]) {
      if (!String(campus[field] || "").trim()) issues.push({ level: "error", area: "盤查邊界", message: `${campus.id || "分據點"} 缺少 ${field === "name" ? "名稱" : field === "city" ? "縣市" : field === "district" ? "鄉鎮市區" : field === "postalCode" ? "郵遞區號" : "地址"}` });
    }
    if (campus.meterAvailable === "是" && !campus.meterNumber) issues.push({ level: "error", area: "盤查邊界", message: `${campus.id} 已選可取得電號，須填寫電號` });
    if (campus.meterAvailable === "是" && !campus.sharedMeter) issues.push({ level: "error", area: "盤查邊界", message: `${campus.id} 已選可取得電號，須填寫是否為共用電表` });
    if (campus.meterAvailable === "否" && !campus.meterUnavailableReason) issues.push({ level: "error", area: "盤查邊界", message: `${campus.id} 無法取得電號，須填寫原因` });
    const periods = campus.operatingPeriods || [];
    if (!periods.length || periods.some((period) => !period.startDate || !period.endDate)) issues.push({ level: "error", area: "盤查邊界", message: `${campus.id} 須填寫完整營運期間起訖日` });
  }
  if (!project.sources.length) issues.push({ level: "warning", area: "排放源", message: "尚未新增排放源" });
  const equipmentKeys = new Set();
  const results = calculateProject(project, data);
  for (const source of results.sources) {
    const label = `${source.campusId || "未選分據點"} ${source.equipmentId || source.equipmentName || "未命名設備"}`;
    const requiredSourceFields = ["campusId", "equipmentId", "equipmentCode", "equipmentName", "materialCode", "materialName", "emissionType"];
    if (source.used !== "無") requiredSourceFields.push("activityUnit", "dataSource", "preservationUnit");
    for (const field of requiredSourceFields) {
      const labels = { campusId: "分據點", equipmentId: "設備編號", equipmentCode: "設備代碼", equipmentName: "設備名稱", materialCode: "原燃物料代碼", materialName: "原燃物料名稱", emissionType: "排放型式", activityUnit: "活動數據單位", dataSource: "數據來源", preservationUnit: "保存單位" };
      if (!String(source[field] || "").trim()) issues.push({ level: "error", area: "排放源", message: `${label} 缺少${labels[field] || field}` });
    }
    if (source.campusId && !campusIds.has(source.campusId)) issues.push({ level: "error", area: "排放源", message: `${label} 所屬分據點不存在` });
    if (source.equipmentCode && !data.equipmentCodes.some((item) => item.code === String(source.equipmentCode))) issues.push({ level: "error", area: "排放源", message: `${label} 設備代碼不在官方代碼表` });
    if (source.materialCode && !data.materialCodes.some((item) => item.code === String(source.materialCode))) issues.push({ level: "error", area: "排放源", message: `${label} 原燃物料代碼不在官方代碼表` });
    const quantity = numeric(source.quantity);
    if (quantity === null || !Number.isInteger(quantity) || quantity < 1 || quantity > 999999) issues.push({ level: "error", area: "排放源", message: `${label} 設備數量須為 1 至 999999 的整數` });
    if (["製程", "逸散", "外購電力"].includes(source.emissionType) && !source.category) issues.push({ level: "error", area: "排放源", message: `${label} 缺少製程／逸散／外購電力類別` });
    if (source.category?.includes("其他") && !source.otherCategory) issues.push({ level: "error", area: "排放源", message: `${label} 類別為其他時須填寫說明` });
    if (source.emissionType === "外購電力" && !source.energySource) issues.push({ level: "error", area: "排放源", message: `${label} 缺少電力來源` });
    const key = `${source.campusId}|${source.equipmentId}`;
    if (equipmentKeys.has(key)) issues.push({ level: "warning", area: "排放源", message: `設備編號重複：${label}` });
    equipmentKeys.add(key);
    source.errors.forEach((message) => issues.push({ level: "error", area: "排放量計算", message: `${label}：${message}` }));
    source.warnings.forEach((message) => issues.push({ level: "warning", area: "排放量計算", message: `${label}：${message}` }));
  }
  return { issues, results, errorCount: issues.filter((item) => item.level === "error").length, warningCount: issues.filter((item) => item.level === "warning").length };
}

export function applyPreset(source, preset, data) {
  const merged = {
    ...source,
    ...preset,
    uid: source.uid,
    campusId: source.campusId,
    building: source.building,
    equipmentId: source.equipmentId,
    department: source.department,
    location: source.location,
    quantity: source.quantity,
    activityData: source.activityData,
    note: source.note,
    detection: source.detection || {},
    gasFactors: (preset.gasFactors || []).map((item) => ({ ...item })),
  };
  if (!merged.gasFactors.length) {
    const official = data.emissionFactors.filter((item) => item.emissionType === merged.emissionType && item.code === String(merged.materialCode));
    const gases = [...new Set(official.map((item) => normalizedGas(item.gas)))].slice(0, 3);
    if (gases.length) merged.gasFactors = gases.map((gas) => ({ gas, factor: "", factorUnit: "", factorSource: "", factorKind: "國家排放係數", gwp: "" }));
  }
  return merged;
}


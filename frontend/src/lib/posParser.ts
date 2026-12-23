export interface PosSkuItem {
  skuCode: string;
  name: string;
  category: string;
  unitPriceEur: number;
  stockUnits: number;
  dailyTurnover: number;
  daysToExpiry: number;
  daysOfCover: number;
  riskLevel: "high" | "medium" | "low";
  recommendedCashbackBps: number;
  reason: string;
}

export const SAMPLE_AGORA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<AgoraExport merchant="Tapas Sol Madrid" posVersion="AgoraPOS 8.4" exportedAt="2026-12-23T02:30:00Z">
  <Inventory>
    <Item>
      <SkuCode>SKU-IPA-042</SkuCode>
      <Name>Craft IPA 500ml (Overstock)</Name>
      <Category>Beverages</Category>
      <UnitPriceEur>6.50</UnitPriceEur>
      <StockUnits>94</StockUnits>
      <DailyTurnover>8</DailyTurnover>
      <DaysToExpiry>5</DaysToExpiry>
    </Item>
    <Item>
      <SkuCode>SKU-JAMON-09</SkuCode>
      <Name>Iberico Ham Platter (Happy Hour)</Name>
      <Category>Tapas</Category>
      <UnitPriceEur>16.00</UnitPriceEur>
      <StockUnits>28</StockUnits>
      <DailyTurnover>6</DailyTurnover>
      <DaysToExpiry>3</DaysToExpiry>
    </Item>
    <Item>
      <SkuCode>SKU-RIOJA-19</SkuCode>
      <Name>Rioja Reserva 2019 Bottle</Name>
      <Category>Wine</Category>
      <UnitPriceEur>24.00</UnitPriceEur>
      <StockUnits>42</StockUnits>
      <DailyTurnover>2</DailyTurnover>
      <DaysToExpiry>180</DaysToExpiry>
    </Item>
    <Item>
      <SkuCode>SKU-PAELLA-02</SkuCode>
      <Name>Seafood Paella (2 pax)</Name>
      <Category>Mains</Category>
      <UnitPriceEur>32.00</UnitPriceEur>
      <StockUnits>15</StockUnits>
      <DailyTurnover>12</DailyTurnover>
      <DaysToExpiry>1</DaysToExpiry>
    </Item>
    <Item>
      <SkuCode>SKU-CHURRO-05</SkuCode>
      <Name>Churros &amp; Hot Chocolate</Name>
      <Category>Desserts</Category>
      <UnitPriceEur>5.50</UnitPriceEur>
      <StockUnits>60</StockUnits>
      <DailyTurnover>18</DailyTurnover>
      <DaysToExpiry>2</DaysToExpiry>
    </Item>
  </Inventory>
</AgoraExport>`;

export const SAMPLE_POS_CSV = `sku_code,name,category,unit_price_eur,stock_units,daily_turnover,days_to_expiry
SKU-IPA-042,Craft IPA 500ml (Overstock),Beverages,6.50,94,8,5
SKU-JAMON-09,Iberico Ham Platter (Happy Hour),Tapas,16.00,28,6,3
SKU-SANGRIA-11,House Sangria Pitcher,Beverages,14.00,35,5,2
SKU-TORTILLA-03,Spanish Tortilla Slice,Tapas,4.50,40,14,1
SKU-VERMOUTH-07,Artisan Vermouth Reserve,Spirits,9.00,52,3,90`;

function enrichSku(raw: {
  skuCode: string;
  name: string;
  category: string;
  unitPriceEur: number;
  stockUnits: number;
  dailyTurnover: number;
  daysToExpiry: number;
}): PosSkuItem {
  const turnover = Math.max(0.1, raw.dailyTurnover);
  const daysOfCover = Number((raw.stockUnits / turnover).toFixed(1));

  let riskLevel: "high" | "medium" | "low" = "low";
  let recommendedCashbackBps = 500;
  let reason = "Healthy turnover — optional 5% loyalty boost";

  if (raw.daysToExpiry <= 5 && daysOfCover > raw.daysToExpiry) {
    riskLevel = "high";
    recommendedCashbackBps = 1200;
    reason = `Perishable overstock: ${daysOfCover}d stock vs ${raw.daysToExpiry}d expiry — trigger 12% instant XLM cashback`;
  } else if (daysOfCover >= 14) {
    riskLevel = "medium";
    recommendedCashbackBps = 800;
    reason = `Slow mover (${daysOfCover} days of cover) — recommend 8% Soroban rebate pool`;
  } else if (raw.daysToExpiry <= 3) {
    riskLevel = "medium";
    recommendedCashbackBps = 800;
    reason = `Short shelf life (${raw.daysToExpiry}d) — Happy Hour 8% cashback clears stock before waste`;
  }

  return {
    ...raw,
    daysOfCover,
    riskLevel,
    recommendedCashbackBps,
    reason,
  };
}

export function parseAgoraXml(xmlText: string): PosSkuItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  const parseErr = doc.querySelector("parsererror");
  if (parseErr) {
    throw new Error("Invalid XML format. Expected Ágora POS <AgoraExport><Inventory><Item> structure.");
  }
  const nodes = Array.from(doc.querySelectorAll("Item"));
  if (nodes.length === 0) {
    throw new Error("No <Item> elements found in XML export.");
  }
  const getText = (el: Element, tag: string, fallback = "") =>
    el.querySelector(tag)?.textContent?.trim() || fallback;

  return nodes.map((node) =>
    enrichSku({
      skuCode: getText(node, "SkuCode", "SKU-UNKNOWN"),
      name: getText(node, "Name", "Unnamed SKU"),
      category: getText(node, "Category", "General"),
      unitPriceEur: Number(getText(node, "UnitPriceEur", "10")) || 10,
      stockUnits: Number(getText(node, "StockUnits", "10")) || 0,
      dailyTurnover: Number(getText(node, "DailyTurnover", "5")) || 1,
      daysToExpiry: Number(getText(node, "DaysToExpiry", "30")) || 30,
    })
  );
}

export function parsePosCsv(csvText: string): PosSkuItem[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error("CSV must contain a header row and at least one SKU row.");
  }
  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const idx = (key: string, fallbackIdx: number) => {
    const found = headers.indexOf(key);
    return found >= 0 ? found : fallbackIdx;
  };

  return lines.slice(1).map((line) => {
    const cols = line.split(",").map((c) => c.trim());
    return enrichSku({
      skuCode: cols[idx("sku_code", 0)] || "SKU-CSV",
      name: cols[idx("name", 1)] || "POS Item",
      category: cols[idx("category", 2)] || "General",
      unitPriceEur: Number(cols[idx("unit_price_eur", 3)]) || 10,
      stockUnits: Number(cols[idx("stock_units", 4)]) || 0,
      dailyTurnover: Number(cols[idx("daily_turnover", 5)]) || 1,
      daysToExpiry: Number(cols[idx("days_to_expiry", 6)]) || 30,
    });
  });
}

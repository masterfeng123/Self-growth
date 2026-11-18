/** 國家→常用幣別 猜測，匯率查詢（免費 open.er-api.com，不需要 API key） */

const COUNTRY_CURRENCY: Record<string, string> = {
  日本: 'JPY', 韓國: 'KRW', 南韓: 'KRW',
  泰國: 'THB', 峇里島: 'IDR', 印尼: 'IDR', 越南: 'VND',
  馬來西亞: 'MYR', 新加坡: 'SGD', 香港: 'HKD', 澳門: 'MOP',
  菲律賓: 'PHP', 中國: 'CNY', 大陸: 'CNY',
  美國: 'USD', 加拿大: 'CAD', 澳洲: 'AUD', 紐西蘭: 'NZD',
  英國: 'GBP',
  法國: 'EUR', 義大利: 'EUR', 德國: 'EUR', 西班牙: 'EUR', 荷蘭: 'EUR', 歐洲: 'EUR', 歐盟: 'EUR',
  台灣: 'TWD', 臺灣: 'TWD',
};

/** 從國家名稱猜幣別，猜不到就當台幣（不換算） */
export function guessCurrency(country: string): string {
  const s = String(country || '').trim();
  for (const [k, v] of Object.entries(COUNTRY_CURRENCY)) {
    if (s.includes(k)) return v;
  }
  return 'TWD';
}

interface RateCache { date: string; rate: number }
const cache: Record<string, RateCache> = {};

/** 把某幣別金額換算成台幣；查不到匯率回 null（不中斷，讓呼叫端自己決定怎麼顯示） */
export async function toTWD(amount: number, currency: string): Promise<number | null> {
  const cur = String(currency || 'TWD').toUpperCase();
  if (cur === 'TWD') return amount;

  const today = new Date().toLocaleDateString('sv');
  const hit = cache[cur];
  if (hit && hit.date === today) return amount * hit.rate;

  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${cur}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json() as any;
    const rate = data?.rates?.TWD;
    if (typeof rate !== 'number') return null;
    cache[cur] = { date: today, rate };
    return amount * rate;
  } catch {
    return null;
  }
}

// frame/action-spec.js — опорный код из app-frame-canon.md, раздел 5
function checkInput(schema, raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['ожидается объект'] };
  const errors = [], value = {};
  for (const key of Object.keys(raw)) if (!Object.hasOwn(schema, key)) errors.push(`${key}: лишнее поле`);
  for (const [key, rule] of Object.entries(schema)) {
    const v = raw[key];
    if (v === undefined || v === null || v === '') { if (rule.required) errors.push(`${key}: обязательное поле`); continue; }
    if (rule.type === 'number') {                           // число приходит числом (тело) или строкой (строка запроса)
      const number = typeof v === 'number' ? v : Number(v);
      if (Number.isFinite(number)) value[key] = number; else errors.push(`${key}: ожидается число`);
      continue;
    }
    if (typeof v !== 'string') { errors.push(`${key}: ожидается строка`); continue; }
    const text = v.trim();
    if (rule.required && text === '') { errors.push(`${key}: обязательное поле`); continue; }
    if (rule.maxLength && text.length > rule.maxLength) errors.push(`${key}: длиннее ${rule.maxLength} знаков`);
    if (rule.oneOf && !rule.oneOf.includes(text)) errors.push(`${key}: допустимо одно из: ${rule.oneOf.join(', ')}`);
    value[key] = text;
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: Object.freeze(value) };
}

class ActionSpec {
  constructor({ name, kind = 'command', title = name, input = {}, output, permission, run }) {   // kind: 'command' | 'query'
    if (!/^[A-Z][A-Za-z]*\.[a-z][A-Za-z]*$/.test(name)) throw new Error(`паспорт: имя «${name}» не вида Территория.глагол`);
    if (!Array.isArray(output) || !output.length) throw new Error(`паспорт ${name}: не объявлены квитанции`);
    if (!permission) throw new Error(`паспорт ${name}: не объявлено право`);
    Object.freeze(Object.assign(this, { name, kind, title, input, output, permission, run }));
  }
  describe() { const { name, kind, title, input, output, permission } = this; return { name, kind, title, input, output, permission }; }
  async call(raw, ctx) {                                    // исполняемая обёртка двери → единый конверт
    if (!ctx?.actor?.rights.includes(this.permission)) return { ok: false, code: 'forbidden', detail: { permission: this.permission } };
    const checked = checkInput(this.input, raw);
    if (!checked.ok) return { ok: false, code: 'bad_input', detail: { errors: checked.errors } };
    try {
      const receipt = await this.run(checked.value, ctx);
      if (!receipt || !this.output.includes(receipt.kind)) throw new Error(`дверь ${this.name}: необъявленная квитанция ${receipt?.kind}`);
      if (receipt.kind === 'Denied') return { ok: false, code: 'denied', detail: { reason: receipt.reason } };
      return { ok: true, receipt };
    } catch (error) {
      return { ok: false, code: 'crashed', detail: { message: error.message } };
    }
  }
}

const denied = reason => ({ kind: 'Denied', reason });

function routesFrom(specs) {                                // 'Tickets.open' → POST /api/tickets/open; вопрос → GET
  return specs.map(spec => {
    const [territory, verb] = spec.name.split('.');
    return { method: spec.kind === 'query' ? 'GET' : 'POST', path: `/api/${territory.toLowerCase()}/${verb}`,
             passport: spec.describe(), call: (raw, ctx) => spec.call(raw, ctx) };
  });
}

module.exports = { checkInput, ActionSpec, denied, routesFrom };

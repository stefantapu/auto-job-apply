// LinkedIn's native Easy Apply UI only. No answers, credentials or CVs are persisted.
(function (root) {
  const text = node => (node?.innerText || node?.textContent || '').replace(/\s+/g, ' ').trim();
  const visible = node => !!node && !node.hidden && node.getAttribute('aria-hidden') !== 'true'
    && !!(node.getClientRects().length || (['radio', 'checkbox'].includes(node.type) && [...(node.labels || [])].some(label => !label.hidden && label.getClientRects().length)));
  const enabled = node => !node.disabled && node.getAttribute('aria-disabled') !== 'true';
  const dialogs = doc => [...doc.querySelectorAll('dialog[open], [role="dialog"], .artdeco-modal')]
    .filter(visible).filter((node, _, all) => !all.some(other => other !== node && node.contains(other)));
  const isApplication = node => !!node.querySelector('.jobs-easy-apply-content, form[data-test-easy-apply-form]')
    || /^(?:Apply to |Solicitud para |Solicitar empleo en |Подать заявку в )/i.test(text(node.querySelector('h2, h1, [role="heading"]')));
  const actionPatterns = {
    next: /^(?:Next|Continue|Continue to next step|Siguiente|Continuar|Далее)$/i,
    review: /^(?:Review|Review your application|Revisar|Revisar solicitud|Проверить|Проверить заявку)$/i,
    back: /^(?:Back|Back to previous step|Atrás|Назад)$/i,
    submit: /^(?:Submit application|Enviar solicitud|Отправить заявку)$/i
  };
  function actions(dialog) {
    const controls = [...dialog.querySelectorAll('button')].filter(node => visible(node) && enabled(node));
    return Object.fromEntries(Object.entries(actionPatterns).map(([name, pattern]) => {
      const matches = controls.filter(node => pattern.test(text(node)) || pattern.test(node.getAttribute('aria-label') || ''));
      return [name, matches.length === 1 ? matches[0] : null];
    }));
  }
  function label(node, doc) {
    const labelled = (node.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map(id => text(doc.getElementById(id))).filter(Boolean).join(' ');
    const labelText = item => {
      const clone = item.cloneNode(true);
      clone.querySelectorAll('input, textarea, select, button, [role="combobox"]').forEach(control => control.remove());
      return text(clone);
    };
    return labelled || [...(node.labels || [])].map(labelText).filter(Boolean).join(' ')
      || node.getAttribute('aria-label') || node.getAttribute('placeholder') || node.name || '';
  }
  function create({ doc, currentJobId, surface, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), uuid = () => root.crypto.randomUUID() }) {
    let session = null;
    const ids = new WeakMap();
    let sequence = 0;
    const id = node => { if (!ids.has(node)) ids.set(node, `f${++sequence}`); return ids.get(node); };
    const fail = (code, extra = {}) => ({ ok: false, code, ...extra });
    const sameJob = jobId => /^\d+$/.test(jobId || '') && currentJobId() === jobId;
    function begin(jobId) {
      if (!sameJob(jobId)) return fail('JOB_CHANGED');
      if (dialogs(doc).some(isApplication)) return fail('APPLICATION_ALREADY_OPEN');
      session?.observer?.disconnect();
      session = { jobId, dialog: null, signature: '', stateId: null, confirmation: null, submitting: false };
      // Capture before the optional manual post-apply auto-close removes the confirmation.
      if (root.MutationObserver) {
        session.observer = new root.MutationObserver(() => captureConfirmation());
        session.observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
      }
      return { ok: true };
    }
    function captureConfirmation() {
      if (!session?.submitting || !sameJob(session.jobId)) return;
      const confirmation = dialogs(doc).find(node => !session.beforeSubmit?.has(node) && /(?:Your application was sent to|Application (?:was )?submitted|Solicitud enviada|Заявка отправлена)/i.test(text(node))
        && !node.querySelector('input:not([type="hidden"]), textarea, select'));
      if (confirmation) session.confirmation = text(confirmation).slice(0, 2000);
    }
    function findDialog(jobId) {
      if (!sameJob(jobId)) return fail('JOB_CHANGED');
      if (!session || session.jobId !== jobId) return fail('APPLY_SESSION_REQUIRED', { detail: 'Open this job with apply_job before accessing its form.' });
      const candidates = dialogs(doc).filter(isApplication);
      if (candidates.length !== 1) return fail(candidates.length ? 'APPLICATION_AMBIGUOUS' : 'APPLICATION_NOT_OPEN');
      const dialog = candidates[0];
      const explicitIds = [...dialog.querySelectorAll('a[href*="/jobs/view/"]')]
        .map(node => node.getAttribute('href').match(/\/jobs\/view\/(\d+)/)?.[1]).filter(Boolean);
      if (explicitIds.some(value => value !== jobId)) return fail('APPLICATION_JOB_MISMATCH');
      if (session.dialog && session.dialog !== dialog) return fail('APPLICATION_REPLACED');
      session.dialog = dialog;
      return { ok: true, dialog };
    }
    function fields(dialog) {
      const nodes = [...dialog.querySelectorAll('input, textarea, select, [role="combobox"]')]
        .filter((node, index, all) => all.indexOf(node) === index)
        .filter(node => node.type === 'file' || (node.type !== 'hidden' && visible(node)))
        .filter(node => !['submit', 'button', 'reset'].includes(node.type));
      const radioGroups = new Map();
      const result = [];
      for (const node of nodes) {
        if (node.type === 'radio') {
          // Unnamed radios are independent; never merge separate fieldsets with the same name.
          const groupRoot = node.closest('fieldset, [role="radiogroup"]') || dialog;
          const key = `${id(groupRoot)}:${node.name || id(node)}`;
          if (radioGroups.has(key)) { radioGroups.get(key).nodes.push(node); continue; }
          const field = { node, nodes: [node], type: 'radio', groupRoot };
          radioGroups.set(key, field); result.push(field);
        } else result.push({ node, nodes: [node], type: node.tagName === 'SELECT' ? 'select' : node.tagName === 'TEXTAREA' ? 'textarea' : node.type || 'custom' });
      }
      return result.map(field => {
        const { node, nodes, type } = field;
        const options = type === 'select' ? [...node.options].map(option => ({ value: option.value, label: text(option), disabled: option.disabled }))
          : type === 'radio' ? nodes.map(item => ({ value: item.value, label: label(item, doc), disabled: !enabled(item) })) : undefined;
        const autocomplete = node.getAttribute('role') === 'combobox' || !!node.getAttribute('aria-autocomplete') || !!node.getAttribute('list');
        return { ...field, data: { fieldId: id(node), label: type === 'radio' ? text(field.groupRoot.querySelector('legend')) || label(field.groupRoot, doc) || label(node, doc) : label(node, doc),
          type, required: nodes.some(item => item.required || item.getAttribute('aria-required') === 'true'), disabled: nodes.every(item => !enabled(item)),
          supported: ['text', 'email', 'tel', 'url', 'number', 'date', 'textarea', 'select', 'radio', 'checkbox', 'file'].includes(type) && !node.readOnly,
          autocomplete, value: type === 'file' ? [...node.files].map(file => ({ name: file.name, size: file.size }))
            : type === 'checkbox' ? node.checked : type === 'radio' ? nodes.find(item => item.checked)?.value ?? null : node.value ?? null,
          ...(options ? { options } : {}), ...(type === 'file' ? { accept: node.accept, multiple: node.multiple } : {}),
          ...(node.maxLength > 0 ? { maxLength: node.maxLength } : {}),
          ...(node.min ? { min: node.min } : {}), ...(node.max ? { max: node.max } : {}) } };
      });
    }
    function read(jobId) {
      const found = findDialog(jobId);
      if (!found.ok) return found;
      const { dialog } = found;
      const refs = fields(dialog);
      const controls = actions(dialog);
      if (dialog.querySelector('[aria-busy="true"], .artdeco-loader')
        || (!refs.length && !Object.values(controls).some(Boolean))) return fail('FORM_LOADING');
      const errors = [...dialog.querySelectorAll('[role="alert"], .artdeco-inline-feedback--error, [aria-invalid="true"], .fb-dash-form-element__error-field')]
        .filter(visible).map(node => text(node) || node.getAttribute('aria-label') || 'Invalid field').filter(Boolean);
      const status = controls.submit && !controls.next && !controls.review ? 'review' : 'form';
      const copy = dialog.cloneNode(true);
      copy.querySelectorAll('script, style, [aria-hidden="true"]').forEach(node => node.remove());
      if (status !== 'review') copy.querySelectorAll('input, textarea, select, button, label, legend').forEach(node => node.remove());
      const body = (copy.innerText || copy.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      const limit = status === 'review' ? 16000 : 4000;
      const data = { jobId, status,
        title: text(dialog.querySelector('h2, h1, [role="heading"]')), fields: refs.map(field => field.data),
        actions: Object.keys(controls).filter(key => controls[key]), errors: [...new Set(errors)], text: body.slice(0, limit), textTruncated: body.length > limit };
      const signature = JSON.stringify(data);
      if (signature !== session.signature) { session.signature = signature; session.stateId = uuid(); }
      session.refs = refs; session.controls = controls;
      return { ok: true, ...data, stateId: session.stateId };
    }
    async function waitForForm(jobId, expiresAt) {
      const deadline = Math.min(expiresAt - 300, Date.now() + 5000);
      let result;
      let last = '', stable = 0;
      do {
        result = read(jobId);
        if (result.ok) {
          stable = result.stateId === last ? stable + 1 : 0;
          last = result.stateId;
          if (stable >= 2) return result;
        } else {
          if (!['APPLICATION_NOT_OPEN', 'FORM_LOADING'].includes(result.code)) return result;
          last = ''; stable = 0;
        }
        await sleep(150);
      } while (Date.now() < deadline);
      return result.ok ? fail('FORM_LOADING') : result;
    }
    function checked(jobId, stateId) {
      const state = read(jobId);
      return !state.ok ? { ...state, attempted: false } : state.stateId !== stateId ? fail('FORM_CHANGED', { attempted: false, form: state }) : state;
    }
    const dispatch = (node, name) => node.dispatchEvent(new root.Event(name, { bubbles: true, composed: true }));
    function setValue(node, value) {
      const proto = node.tagName === 'TEXTAREA' ? root.HTMLTextAreaElement.prototype : node.tagName === 'SELECT' ? root.HTMLSelectElement.prototype : root.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, value);
      dispatch(node, 'input'); dispatch(node, 'change');
    }
    function plan(field, value) {
      if (!field || !field.data.supported || field.data.disabled || field.type === 'file') throw Error('FIELD_UNSUPPORTED');
      if (field.type === 'checkbox') { if (typeof value !== 'boolean') throw Error('INVALID_FIELD_VALUE'); return { field, value }; }
      if (typeof value !== 'string') throw Error('INVALID_FIELD_VALUE');
      if (field.data.maxLength && value.length > field.data.maxLength) throw Error('INVALID_FIELD_VALUE');
      if (['radio', 'select'].includes(field.type)) {
        const exact = field.data.options.filter(option => !option.disabled && option.value === value);
        const options = exact.length ? exact : field.data.options.filter(option => !option.disabled && option.label === value);
        if (options.length !== 1) throw Error('OPTION_NOT_FOUND_OR_AMBIGUOUS');
        return { field, value: options[0].value };
      }
      if (field.type === 'number' && value && (!Number.isFinite(Number(value))
        || (field.node.min && Number(value) < Number(field.node.min)) || (field.node.max && Number(value) > Number(field.node.max)))) throw Error('INVALID_FIELD_VALUE');
      return { field, value };
    }
    async function fill(args) {
      const state = checked(args.jobId, args.stateId);
      if (!state.ok) return state;
      const seen = new Set();
      let plans;
      try {
        plans = args.answers.map(answer => {
          if (seen.has(answer.fieldId)) throw Error('DUPLICATE_FIELD');
          seen.add(answer.fieldId);
          return plan(session.refs.find(field => field.data.fieldId === answer.fieldId), answer.value);
        });
      } catch (error) { return fail(error.message, { attempted: false }); }
      const changed = [];
      for (const { field, value } of plans) {
        if (!sameJob(args.jobId) || !field.node.isConnected) return fail('FORM_CHANGED', { changed });
        try {
          if (field.type === 'checkbox') { if (field.node.checked !== value) field.node.click(); }
          else if (field.type === 'radio') { const node = field.nodes.find(item => item.value === value); if (!node.checked) node.click(); }
          else {
            setValue(field.node, value);
            if (field.data.autocomplete && value) {
              let option = null;
              for (let attempt = 0; attempt < 15; attempt++) {
                if (!sameJob(args.jobId)) return fail('JOB_CHANGED', { changed });
                const listId = field.node.getAttribute('aria-controls') || field.node.getAttribute('aria-owns') || field.node.getAttribute('list');
                const list = listId ? doc.getElementById(listId) : null;
                const options = list ? [...list.querySelectorAll('[role="option"], option')].filter(item => enabled(item) && (item.tagName === 'OPTION' || visible(item))) : [];
                const matches = options.filter(item => text(item) === value || item.value === value);
                if (matches.length === 1) { option = matches[0]; break; }
                await sleep(100);
              }
              if (!option) return fail('AUTOCOMPLETE_SELECTION_REQUIRED', { changed, form: read(args.jobId) });
              if (option.tagName !== 'OPTION') option.click();
            }
          }
          changed.push(field.data.fieldId);
          await sleep(80);
          const actual = field.type === 'checkbox' ? field.node.checked : field.type === 'radio' ? field.nodes.find(node => node.checked)?.value : field.node.value;
          if (actual !== value) return fail('FIELD_VALUE_NOT_CONFIRMED', { changed, form: read(args.jobId) });
        } catch { return fail('RESULT_UNKNOWN', { changed, form: read(args.jobId) }); }
      }
      const form = read(args.jobId);
      return { ok: form.ok, changed, form };
    }
    function invalidRequired() {
      return session.refs.some(field => !field.data.disabled && (field.node.validity?.valid === false || field.nodes.some(node => node.getAttribute('aria-invalid') === 'true')
        || (field.data.required && (field.type === 'checkbox' ? !field.node.checked : field.type === 'file' ? !field.node.files.length : field.type === 'radio' ? !field.nodes.some(node => node.checked) : !field.node.value))));
    }
    async function advance(args, expiresAt) {
      const state = checked(args.jobId, args.stateId);
      if (!state.ok) return state;
      const submit = args.action === 'submit';
      if (submit && (args.confirmSubmit !== true || state.status !== 'review')) return fail('REVIEW_AND_CONFIRM_REQUIRED', { attempted: false });
      if (submit && state.textTruncated) return fail('REVIEW_TEXT_TRUNCATED', { attempted: false, detail: 'Review full application in the browser before proceeding; compact MCP review is incomplete.' });
      if (args.action !== 'back' && (state.errors.length || invalidRequired())) return fail('FORM_VALIDATION_FAILED', { attempted: false, form: state });
      const control = session.controls[args.action];
      if (!control) return fail('ACTION_NOT_AVAILABLE', { attempted: false, form: state });
      if (submit) { session.submitting = true; session.beforeSubmit = new Set(dialogs(doc).filter(node => node !== session.dialog)); }
      control.click();
      const deadline = Math.min(expiresAt - 300, Date.now() + 12000);
      let stable = '', repeats = 0;
      while (Date.now() < deadline) {
        await sleep(150);
        if (!sameJob(args.jobId)) return fail('JOB_CHANGED');
        if (submit) {
          captureConfirmation();
          if (session.confirmation) return { ok: true, jobId: args.jobId, applicationSubmitted: true, evidence: session.confirmation };
        }
        const form = read(args.jobId);
        if (form.ok && form.errors.length) return fail('FORM_VALIDATION_FAILED', { form });
        if (!submit && form.ok && form.stateId !== state.stateId) {
          if (stable === form.stateId) repeats++; else { stable = form.stateId; repeats = 0; }
          if (repeats >= 2) return { ok: true, jobId: args.jobId, applicationSubmitted: false, form };
        } else { stable = ''; repeats = 0; }
      }
      return fail('RESULT_UNKNOWN', { jobId: args.jobId, detail: 'Click dispatched; transition/submission not confirmed. Read current state; never blindly retry.' });
    }
    async function upload(args) {
      const state = checked(args.jobId, args.stateId);
      if (!state.ok) return state;
      const field = session.refs.find(item => item.data.fieldId === args.fieldId);
      if (!field || field.type !== 'file' || field.data.disabled) return fail('FILE_FIELD_NOT_FOUND', { attempted: false });
      const file = args.file;
      const allowed = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
      const extension = file?.name?.split('.').pop().toLowerCase();
      if (!allowed[extension] || file.mime !== allowed[extension] || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.base64 || '') || file.base64.length > 7 * 1024 * 1024) return fail('INVALID_UPLOAD', { attempted: false });
      const accepted = (field.node.accept || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
      if (accepted.length && !accepted.some(value => value === `.${extension}` || value === file.mime || value === '*/*' || (value.endsWith('/*') && file.mime.startsWith(value.slice(0, -1))))) return fail('FILE_TYPE_NOT_ACCEPTED', { attempted: false });
      const bytes = Uint8Array.from(root.atob(file.base64), c => c.charCodeAt(0));
      const transfer = new root.DataTransfer();
      transfer.items.add(new root.File([bytes], file.name, { type: file.mime }));
      field.node.files = transfer.files;
      dispatch(field.node, 'input'); dispatch(field.node, 'change');
      await sleep(400);
      const selected = field.node.files[0];
      if (!sameJob(args.jobId) || !selected || selected.name !== file.name || selected.size !== bytes.length) return fail('UPLOAD_NOT_CONFIRMED');
      return { ok: true, jobId: args.jobId, selected: { name: selected.name, size: selected.size },
        detail: 'Native file input populated. Confirm LinkedIn processing and review attachment before submission.', form: read(args.jobId) };
    }
    function applyUrl(jobId, button) {
      if (!sameJob(jobId)) return fail('JOB_CHANGED');
      const panel = surface();
      if (!panel || panel === doc) return fail('JOB_PANEL_NOT_CONFIRMED');
      const status = [...panel.querySelectorAll('.jobs-s-apply__applied, [componentkey*="ApplicationStatus"], .jobs-details-top-card__apply-error')].map(text).join(' ');
      if (/^(?:Applied|Application submitted)\b/i.test(status)) return { ok: true, jobId, apply: { type: 'applied' } };
      if (/(?:No longer accepting applications|This job is no longer available)/i.test(status)) return { ok: true, jobId, apply: { type: 'closed' } };
      if (!button) return { ok: true, jobId, apply: { type: 'unknown' } };
      const name = `${text(button)} ${button.getAttribute('aria-label') || ''}`;
      if (/Easy Apply|Solicitud sencilla|Простая подача/i.test(name)) return { ok: true, jobId, apply: { type: 'easy_apply' } };
      let url;
      try { url = new URL(button.getAttribute('href'), doc.location.href); } catch {}
      // Keep LinkedIn safety redirects intact; never resolve or open the destination here.
      if (url && ['http:', 'https:'].includes(url.protocol) && (url.hostname !== 'www.linkedin.com' || /^\/(?:safety\/go|redir\/redirect)/.test(url.pathname))) return { ok: true, jobId, apply: { type: 'external', url: url.href } };
      if (button.tagName === 'BUTTON' && /^(?:Apply\b|Solicitar\b|Подать заявку)/i.test(name.trim())) return { ok: true, jobId, apply: { type: 'external' } };
      return { ok: true, jobId, apply: { type: 'unknown' } };
    }
    return { begin, read, waitForForm, fill, advance, upload, applyUrl, captureConfirmation };
  }
  const api = { create, actions, label, isApplication };
  if (typeof module !== 'undefined') module.exports = api; else root.LjtcApplications = api;
})(globalThis);

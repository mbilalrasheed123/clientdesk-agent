import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { pkr } from '../data.js'
import { LiveBadge, Sparkline, Donut, Funnel } from '../components/ui.jsx'

function Head({ title, sub, live }) {
  return <header className="page-head"><div><h1>{title}</h1><p className="muted">{sub}</p></div>{live != null && <LiveBadge live={live} />}</header>
}
const uid = (p) => p + Date.now()

/* 2) Knowledge Base — add / edit / delete entries the agent answers from */
export function KnowledgePage() {
  const [items, setItems] = useState([]); const [live, setLive] = useState(false)
  const [form, setForm] = useState({ title: '', category: 'General', body: '' })
  const [editId, setEditId] = useState(null); const [notice, setNotice] = useState(''); const [q, setQ] = useState('')
  useEffect(() => { api.knowledge().then(({ data, live }) => { setItems(data); setLive(live) }) }, [])
  const visible = items.filter(i => [i.title, i.category, i.body].join(' ').toLowerCase().includes(q.toLowerCase()))
  async function save(e) {
    e.preventDefault(); if (!form.title.trim() || !form.body.trim()) return
    const entry = { ...form, id: editId || uid('kb'), updated: 'Just now' }
    try { editId ? await api.updateKnowledge(entry) : await api.createKnowledge(entry); setNotice('Saved on the backend.') }
    catch { setNotice('Backend offline — kept on screen only, not saved. Endpoint: /api/knowledge-base') }
    setItems(editId ? items.map(i => i.id === editId ? entry : i) : [entry, ...items])
    setForm({ title: '', category: 'General', body: '' }); setEditId(null)
  }
  async function remove(id) {
    try { await api.deleteKnowledge(id); setNotice('Deleted on the backend.') }
    catch { setNotice('Backend offline — removed on screen only.') }
    setItems(items.filter(i => i.id !== id)); if (editId === id) setEditId(null)
  }
  return <>
    <Head title="Knowledge Base" sub="Facts the agent may use in replies. Nothing outside this list gets claimed." live={live} />
    <div className="toolbar"><input className="search" placeholder="Search entries…" value={q} onChange={e => setQ(e.target.value)} /></div>
    <section className="two-col wide-left">
      <div className="stack">
        {visible.map(i => <article className="panel" key={i.id}>
          <div className="panel-head"><h2>{i.title}</h2><span className="tag">{i.category}</span></div>
          <p>{i.body}</p><p className="muted small">Updated {i.updated}</p>
          <div className="gate-actions">
            <button className="btn" onClick={() => { setEditId(i.id); setForm({ title: i.title, category: i.category, body: i.body }) }}>Edit</button>
            <button className="btn btn-reject" onClick={() => remove(i.id)}>Delete</button>
          </div></article>)}
        {visible.length === 0 && <p className="muted">No entries match.</p>}
      </div>
      <form className="panel form-panel" onSubmit={save}>
        <h2>{editId ? 'Edit entry' : 'Add entry'}</h2>
        <label>Title<input required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Payment terms" /></label>
        <label>Category<input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} /></label>
        <label>Fact / answer<textarea required rows="5" value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} placeholder="Write only verified facts — the agent will quote this." /></label>
        {notice && <p className="notice">{notice}</p>}
        <div className="gate-actions"><button className="btn btn-primary" type="submit">{editId ? 'Save changes' : 'Add entry'}</button>
          {editId && <button className="btn" type="button" onClick={() => { setEditId(null); setForm({ title: '', category: 'General', body: '' }) }}>Cancel</button>}</div>
      </form>
    </section></>
}

/* 3) Reply templates — Roman Urdu / English */
export function TemplatesPage() {
  const [items, setItems] = useState([]); const [live, setLive] = useState(false)
  const [lang, setLang] = useState('All'); const [notice, setNotice] = useState('')
  const [form, setForm] = useState({ name: '', lang: 'Roman Urdu', body: '' }); const [editId, setEditId] = useState(null)
  useEffect(() => { api.templates().then(({ data, live }) => { setItems(data); setLive(live) }) }, [])
  const visible = items.filter(i => lang === 'All' || i.lang === lang)
  async function save(e) {
    e.preventDefault(); if (!form.name.trim() || !form.body.trim()) return
    const entry = { ...form, id: editId || uid('t') }
    try { editId ? await api.updateTemplate(entry) : await api.createTemplate(entry); setNotice('Saved on the backend.') }
    catch { setNotice('Backend offline — kept on screen only. Endpoint: /api/templates') }
    setItems(editId ? items.map(i => i.id === editId ? entry : i) : [entry, ...items])
    setForm({ name: '', lang: 'Roman Urdu', body: '' }); setEditId(null)
  }
  return <>
    <Head title="Reply Templates" sub="Roman Urdu + English. {name} is filled from the lead. Agent drafts, Ho approves." live={live} />
    <div className="toolbar"><div className="chips">{['All', 'Roman Urdu', 'English'].map(l =>
      <button key={l} className={lang === l ? 'chip active' : 'chip'} onClick={() => setLang(l)}>{l}</button>)}</div></div>
    <section className="two-col wide-left"><div className="stack">
      {visible.map(i => <article className="panel" key={i.id}>
        <div className="panel-head"><h2>{i.name}</h2><span className="tag">{i.lang}</span></div>
        <p className="template-body">{i.body}</p>
        <div className="gate-actions">
          <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(i.body); setNotice('Copied.') } catch { setNotice('Copy blocked by browser — select the text manually.') } }}>Copy</button>
          <button className="btn" onClick={() => { setEditId(i.id); setForm({ name: i.name, lang: i.lang, body: i.body }) }}>Edit</button>
          <button className="btn btn-reject" onClick={async () => { try { await api.deleteTemplate(i.id) } catch { setNotice('Backend offline — removed on screen only.') } setItems(items.filter(x => x.id !== i.id)) }}>Delete</button>
        </div></article>)}
    </div>
      <form className="panel form-panel" onSubmit={save}><h2>{editId ? 'Edit template' : 'Add template'}</h2>
        <label>Name<input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
        <label>Language<select value={form.lang} onChange={e => setForm({ ...form, lang: e.target.value })}><option>Roman Urdu</option><option>English</option></select></label>
        <label>Message<textarea required rows="5" value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} placeholder="Assalam-o-Alaikum {name}, …" /></label>
        {notice && <p className="notice">{notice}</p>}
        <div className="gate-actions"><button className="btn btn-primary" type="submit">{editId ? 'Save changes' : 'Add template'}</button>
          {editId && <button className="btn" type="button" onClick={() => setEditId(null)}>Cancel</button>}</div>
      </form></section></>
}

/* 5) Follow-up reminders */
export function FollowupsPage({ go }) {
  const [items, setItems] = useState([]); const [live, setLive] = useState(false); const [notice, setNotice] = useState('')
  useEffect(() => { api.followups().then(({ data, live }) => { setItems(data.map(f => ({ ...f, done: false }))); setLive(live) }) }, [])
  const groups = [['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['upcoming', 'Upcoming']]
  async function act(f, kind) {
    try { await api.followupAction(f.id, kind); setNotice('Saved on the backend.') }
    catch { setNotice('Backend offline — updated on screen only. Endpoint: POST /api/followups/:id/' + kind) }
    setItems(items.map(x => x.id === f.id ? { ...x, done: kind === 'done', due: kind === 'snooze' ? 'Tomorrow 11:00' : x.due, state: kind === 'snooze' ? 'tomorrow' : x.state } : x))
  }
  return <>
    <Head title="Follow-up Reminders" sub="No lead goes cold quietly — overdue first." live={live} />
    {notice && <p className="notice">{notice}</p>}
    <section className="stack">{groups.map(([state, label]) => {
      const rows = items.filter(f => f.state === state)
      if (!rows.length) return null
      return <article className="panel" key={state}><h2>{label} <span className="tag">{rows.filter(r => !r.done).length} open</span></h2>
        {rows.map(f => <div key={f.id} className={f.done ? 'row static done-row' : 'row static'}>
          <span className="row-main"><b>{f.leadName}</b><small>{f.action}</small></span>
          <span className={`due due-${f.state}`}>{f.done ? 'Done ✓' : f.due}</span>
          {!f.done && <span className="row-actions">
            <button className="btn btn-small" onClick={() => act(f, 'done')}>Mark done</button>
            <button className="btn btn-small" onClick={() => act(f, 'snooze')}>Snooze 1 day</button></span>}
        </div>)}</article>
    })}</section></>
}

/* 7) Weekly report */
export function ReportPage() {
  const [r, setR] = useState(null); const [live, setLive] = useState(false)
  useEffect(() => { api.weeklyReport().then(({ data, live }) => { setR(data); setLive(live) }) }, [])
  if (!r) return <p className="muted">Loading report…</p>
  const maxNiche = Math.max(...r.topNiches.map(n => n[1]), 1)
  return <>
    <Head title="Weekly Report" sub={r.weekLabel + ' · leads, quotes and approvals at a glance.'} live={live} />
    <section className="widget-grid">
      <article className="widget widget-accent"><h3>Leads this week</h3><div className="big-num">{r.leads}</div>
        <Sparkline points={r.byDay.map(d => d[1])} /><p className="muted small">{r.byDay.map(d => d[0]).join(' · ')}</p></article>
      <article className="widget"><h3>Hot / warm / cold</h3><div className="donut-wrap"><Donut hot={r.hot} warm={r.warm} cold={r.cold} />
        <ul className="legend"><li><i className="dot dot-hot" />Hot {r.hot}</li><li><i className="dot dot-warm" />Warm {r.warm}</li><li><i className="dot dot-cold" />Cold {r.cold}</li></ul></div></article>
      <article className="widget"><h3>Quotes</h3><Funnel drafted={r.quotesDrafted} approved={r.quotesApproved} sent={r.quotesSent} />
        <p className="muted small">Rejected: {r.quotesRejected}</p></article>
      <article className="widget"><h3>Pipeline value</h3><div className="big-num">{pkr(r.pipelineValue)}</div>
        <p className="muted small">Avg first reply {r.avgFirstReply} · Spam filtered {r.spamFiltered}</p></article>
    </section>
    <section className="two-col">
      <article className="panel"><h2>Leads by day</h2>
        <table className="leads-table"><thead><tr><th>Day</th><th className="num">Leads</th></tr></thead>
          <tbody>{r.byDay.map(([d, v]) => <tr key={d}><td data-label="Day">{d}</td><td data-label="Leads" className="num"><b>{v}</b></td></tr>)}</tbody></table></article>
      <article className="panel"><h2>Top niches</h2>
        {r.topNiches.map(([n, v]) => <div className="funnel-row" key={n}><span>{n}</span>
          <div className="funnel-bar"><i style={{ width: `${(v / maxNiche) * 100}%` }} /></div><b>{v}</b></div>)}
        <p className="muted small">Approval rate: {r.quotesDrafted ? Math.round((r.quotesApproved / r.quotesDrafted) * 100) : 0}% of drafted quotes approved by Ho.</p></article>
    </section></>
}

/* Login — email + password, forgot link, no fake social login */
export function LoginPage({ go }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const [show, setShow] = useState(false); const [remember, setRemember] = useState(true)
  const [forgot, setForgot] = useState(false); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault(); setBusy(true); setNotice('')
    try {
      if (forgot) { await api.forgotPassword(email); setNotice('If this email has an account, a reset link has been sent.') }
      else { await api.login(email, password, remember); go('dashboard') }
    } catch {
      setNotice(forgot
        ? 'Backend offline (localhost:8787) — reset email NOT sent. Endpoint: POST /api/auth/forgot-password'
        : 'Backend offline (localhost:8787) — login not checked, nothing sent. Endpoint: POST /api/auth/login')
    } finally { setBusy(false) }
  }
  return <div className="login-wrap">
    <form className="panel login-card" onSubmit={submit}>
      <div className="brand login-brand"><span className="brand-mark">CD</span>
        <div><b>ClientDesk</b><small>Lead agent · Digitable</small></div></div>
      <h1>{forgot ? 'Reset password' : 'Welcome back'}</h1>
      <p className="muted">{forgot ? 'Enter your account email and we will send a reset link.' : 'Log in to review leads and approve quotes.'}</p>
      <label>Email<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@digitable.example" /></label>
      {!forgot && <>
        <label>Password<span className="pw-wrap">
          <input type={show ? 'text' : 'password'} required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" />
          <button type="button" className="btn btn-small" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></span></label>
        <div className="login-row">
          <label className="check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember me</label>
          <button type="button" className="link" onClick={() => { setForgot(true); setNotice('') }}>Forgot password?</button>
        </div></>}
      {notice && <p className="notice">{notice}</p>}
      <button className="btn btn-primary login-btn" type="submit" disabled={busy}>{busy ? 'Please wait…' : forgot ? 'Send reset link' : 'Log in'}</button>
      {forgot
        ? <button type="button" className="link login-alt" onClick={() => { setForgot(false); setNotice('') }}>← Back to login</button>
        : <a className="link login-alt" href="#/">Preview dashboard without login (design review only)</a>}
    </form></div>
}

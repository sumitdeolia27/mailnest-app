import { EMPTY_SEARCH, isEmptySearch, type MailView, type SearchCriteria } from '@mailnest/core';
import { Search, Settings, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AccountStatus } from '../../../shared/api';

type Scope = 'all' | 'inbox' | 'unread' | 'starred';
type Prefill = { sender: string; phrase: string };

const SCOPES: [Scope, string][] = [['all', 'All mail'], ['inbox', 'Inbox'], ['unread', 'Unread'], ['starred', 'Starred']];
const RANGES: [number, string][] = [
  [1, '1 day'], [3, '3 days'], [7, '1 week'], [14, '2 weeks'], [31, '1 month'], [62, '2 months'], [183, '6 months'], [366, '1 year'],
];

const UNITS: [number, string][] = [[1024 * 1024, 'MB'], [1024, 'KB'], [1, 'Bytes']];

const NEW_FORM = { ...EMPTY_SEARCH, date: '', range: 1, scope: 'all' as Scope, compare: 'over', size: '', unit: 1024 * 1024 };
type Form = typeof NEW_FORM;

interface Props {
  view: MailView;
  account: AccountStatus;
  search: SearchCriteria | null;
  onSearch(search: SearchCriteria, scope: MailView): void;
  onClear(): void;
  onCreateGroup(prefill: Prefill): void;
  onSettings(): void;
}

export function TopBar({ view, account, search, onSearch, onClear, onCreateGroup, onSettings }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  /** What the options panel is filtering by now, so opening it again shows the same choices. */
  const [applied, setApplied] = useState<Form | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);

  // Going elsewhere, such as from the sidebar, empties the box and drops a search still being typed.
  useEffect(() => {
    if (search) return;
    window.clearTimeout(timer.current);
    setText('');
    setApplied(null);
  }, [search, view]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  const clear = () => {
    window.clearTimeout(timer.current);
    setText('');
    setApplied(null);
    onClear();
  };

  const type = (value: string) => {
    if (!value.trim()) {
      clear();
      setText(value);
      return;
    }
    setText(value);
    setApplied(null);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onSearch({ ...EMPTY_SEARCH, text: value }, { kind: 'all' }), 140);
  };

  return (
    <header className="topbar">
      <div
        className="search"
        role="search"
        ref={box}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !open) return;
          event.stopPropagation();
          setOpen(false);
          input.current?.focus();
        }}
      >
        <Search size={18} aria-hidden="true" />
        <input
          ref={input}
          value={text}
          maxLength={200}
          onChange={(event) => type(event.target.value)}
          placeholder="Search mail and groups"
          aria-label="Search mail and groups"
          aria-keyshortcuts="Control+K"
        />
        {(text || search) && (
          <button className="icon-button" onClick={() => { clear(); input.current?.focus(); }} aria-label="Clear search"><X size={17} /></button>
        )}
        <button className="icon-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Show search options">
          <SlidersHorizontal size={17} />
        </button>
        {open && (
          <SearchPanel
            initial={applied ?? { ...NEW_FORM, text }}
            onSubmit={(criteria, form) => {
              window.clearTimeout(timer.current);
              setOpen(false);
              if (isEmptySearch(criteria)) return clear();
              setApplied(form);
              onSearch(criteria, { kind: form.scope });
            }}
            onCreateGroup={(prefill) => { setOpen(false); onCreateGroup(prefill); }}
          />
        )}
      </div>
      <div className="topbar-end">
        <span className="demo-note">{account.mode === 'gmail' ? <span className="private">{account.email}</span> : 'Demo mail, not connected to Gmail'}</span>
        <button className="icon-button" onClick={onSettings} aria-label="Settings"><Settings size={18} /></button>
      </div>
    </header>
  );
}

interface PanelProps {
  initial: Form;
  onSubmit(criteria: SearchCriteria, form: Form): void;
  onCreateGroup(prefill: Prefill): void;
}

function SearchPanel({ initial, onSubmit, onCreateGroup }: PanelProps) {
  const [form, setForm] = useState(initial);
  const prefix = useId();
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });

  const field = (key: 'from' | 'to' | 'subject' | 'words' | 'without', label: string, autoFocus = false) => (
    <>
      <label htmlFor={prefix + key}>{label}</label>
      <input id={prefix + key} value={form[key]} maxLength={200} autoFocus={autoFocus} onChange={(event) => set({ [key]: event.target.value })} />
    </>
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { date, range, scope: _scope, compare, size, unit, ...criteria } = form;
    const limit = size === '' ? null : Math.round(Number(size) * unit);
    // Whole local days on both sides of the chosen date, so clock changes don't shift the range.
    const edge = (offset: number) => {
      const [year, month, day] = date.split('-').map(Number);
      return new Date(year!, month! - 1, day! + offset).getTime();
    };
    onSubmit({
      ...criteria,
      afterMs: date ? edge(-range) : null,
      beforeMs: date ? edge(range + 1) : null,
      overBytes: compare === 'over' ? limit : null,
      underBytes: compare === 'under' ? limit : null,
    }, form);
  };

  return (
    <form className="search-panel" onSubmit={submit} aria-label="Search options">
      {field('from', 'From', true)}
      {field('to', 'To')}
      {field('subject', 'Subject')}
      {field('words', 'Includes the words')}
      {field('without', "Doesn't have")}
      <label htmlFor={`${prefix}compare`}>Size</label>
      <div className="trio">
        <select id={`${prefix}compare`} value={form.compare} onChange={(event) => set({ compare: event.target.value })}>
          <option value="over">greater than</option>
          <option value="under">less than</option>
        </select>
        <input type="number" min={0} max={1000000} step="any" aria-label="Size amount" value={form.size} onChange={(event) => set({ size: event.target.value })} />
        <select aria-label="Size unit" value={form.unit} onChange={(event) => set({ unit: Number(event.target.value) })}>
          {UNITS.map(([value, label]) => <option key={label} value={value}>{label}</option>)}
        </select>
      </div>
      <label htmlFor={`${prefix}range`}>Date within</label>
      <div className="pair">
        <select id={`${prefix}range`} value={form.range} onChange={(event) => set({ range: Number(event.target.value) })}>
          {RANGES.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
        </select>
        <input type="date" aria-label="of this date" value={form.date} onChange={(event) => set({ date: event.target.value })} />
      </div>
      <label htmlFor={`${prefix}scope`}>Search</label>
      <select id={`${prefix}scope`} value={form.scope} onChange={(event) => set({ scope: event.target.value as Scope })}>
        {SCOPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <label className="check wide">
        <input type="checkbox" checked={form.hasAttachment} onChange={(event) => set({ hasAttachment: event.target.checked })} />
        Has attachment
      </label>
      <div className="panel-actions wide">
        <button type="button" className="text-button" onClick={() => onCreateGroup({ sender: form.from.trim(), phrase: form.subject.trim() })}>Create group</button>
        <button type="submit" className="primary">Search</button>
      </div>
    </form>
  );
}

import { create } from 'zustand';
import { common, getM } from '@/i18n';
import { copyText } from '@/lib/format';
export interface Toast { id: number; text: string; tone: 'info' | 'good' | 'bad'; action?: { label: string; run: () => void } }
export const useToasts = create<{ items: Toast[] }>()(() => ({ items: [] }));
let seq = 0;
export function toast(text: string, tone: Toast['tone'] = 'info', action?: Toast['action']) {
  const id = ++seq;
  useToasts.setState((s) => ({ items: [...s.items.slice(-2), { id, text, tone, action }] }));
  setTimeout(() => dismissToast(id), tone === 'bad' || action ? 7000 : 3200);
}
export const dismissToast = (id: number) => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));

/** Copies and says how it went. */
export async function copy(text: string) { const c = getM(common); if (await copyText(text)) toast(c.copied, 'good'); else toast(c.copyFail, 'bad'); }

export interface ConfirmRequest { title: string; body?: string; confirmLabel: string; danger?: boolean; /** Not about the current section: stays open when the section changes, also on start. */ keep?: boolean; resolve: (ok: boolean) => void }
export const useConfirm = create<{ req: ConfirmRequest | null }>()(() => ({ req: null }));
/** `if (await confirm({ title, body, confirmLabel, danger: true })) …` */
export const confirm = (o: Omit<ConfirmRequest, 'resolve'>) =>
  new Promise<boolean>((resolve) => { useConfirm.getState().req?.resolve(false); useConfirm.setState({ req: { ...o, resolve } }); });
/** The section changed: a question about the previous one counts as refused. */
export function dismissConfirm() { const { req } = useConfirm.getState(); if (!req || req.keep) return; req.resolve(false); useConfirm.setState({ req: null }); }

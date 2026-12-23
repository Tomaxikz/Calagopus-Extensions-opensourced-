import { axiosInstance } from '@/api/axios.ts';

const base = (server: string) => `/api/client/servers/${server}/extensions/dev.tomaxikz.filetools/documents`;

export interface Border {
  style: string;
  color?: string;
}

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  fill?: string;
  size?: number;
  font?: string;
  align?: string;
  valign?: string;
  wrap?: boolean;
  indent?: number;
  border_top?: Border;
  border_right?: Border;
  border_bottom?: Border;
  border_left?: Border;
  num_format?: string;
}

export interface SheetCell {
  r: number;
  c: number;
  d?: string;
  v?: string;
  f?: string;
  s?: number;
  k: 'n' | 's' | 'b' | 'e' | 'd';
}

export interface Sheet {
  name: string;
  hidden?: boolean;
  rows: number;
  cols: number;
  cells: SheetCell[];
  merges: [number, number, number, number][];
  col_widths: [number, number][];
  row_heights: [number, number][];
  hidden_cols: number[];
  hidden_rows: number[];
  default_col_width: number;
  default_row_height: number;
  frozen_rows: number;
  frozen_cols: number;
}

export interface Book {
  format: 'xlsx' | 'csv';
  sheets: Sheet[];
  styles: CellStyle[];
}

export interface CellEdit {
  sheet: number;
  row: number;
  col: number;
  value: string;
}

export type BorderPatch = Border;

export interface StylePatch {
  clear?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  fill?: string;
  size?: number;
  font?: string;
  align?: string;
  valign?: string;
  wrap?: boolean;
  num_format?: string;
  border_top?: BorderPatch;
  border_right?: BorderPatch;
  border_bottom?: BorderPatch;
  border_left?: BorderPatch;
}

export interface CellFormat {
  sheet: number;
  row: number;
  col: number;
  set: StylePatch;
}

export interface MergeEdit {
  sheet: number;
  range: [number, number, number, number];
  merge: boolean;
}

export interface SizeEdit {
  sheet: number;
  col?: number;
  row?: number;
  size: number;
}

export interface SheetChanges {
  edits: CellEdit[];
  formats: CellFormat[];
  merges: MergeEdit[];
  sizes: SizeEdit[];
}

export interface WordImage {
  src: string;
  width: number;
  height: number;
}

export interface WordRun {
  id: number;
  text?: string;
  editable?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  caps?: boolean;
  color?: string;
  highlight?: string;
  font?: string;
  size: number;
  vert?: 'super' | 'sub';
  link?: string;
  image?: WordImage;
}

export interface WordParagraph {
  type: 'paragraph';
  id: number;
  rich?: boolean;
  style?: string;
  heading?: number;
  align?: string;
  marker?: string;
  indent?: number;
  first_line?: number;
  indent_right?: number;
  space_before: number;
  space_after: number;
  line_height?: number;
  shading?: string;
  size: number;
  runs: WordRun[];
}

export interface WordTableCell {
  span: number;
  rowspan: number;
  covered?: boolean;
  fill?: string;
  valign?: string;
  blocks: WordBlock[];
}

export interface WordTable {
  type: 'table';
  columns: number[];
  borders: boolean;
  rows: { header?: boolean; cells: WordTableCell[] }[];
}

export type WordBlock = WordParagraph | WordTable | { type: 'page_break' };

export interface WordDocument {
  page: {
    width: number;
    height: number;
    margin_top: number;
    margin_right: number;
    margin_bottom: number;
    margin_left: number;
  };
  blocks: WordBlock[];
  styles: WordStyle[];
}

export interface WordStyle {
  id: string;
  name: string;
  heading?: number;
  size: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  font?: string;
}

export interface RunEdit {
  run: number;
  text: string;
}

export interface Segment {
  base?: number;
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  highlight?: string;
  size?: number;
  font?: string;
}

export interface ParagraphEdit {
  paragraph: number;
  runs?: Segment[];
  align?: string;
  style?: string;
}

export interface WordChanges {
  edits: RunEdit[];
  paragraphs: ParagraphEdit[];
}

export interface PdfPage {
  width: number;
  height: number;
  rotate: number;
}

export interface PagePick {
  source: number;
  page: number;
  rotate: number;
}

export const getSheet = async (server: string, file: string, signal?: AbortSignal) =>
  (await axiosInstance.get<Book>(`${base(server)}/sheet`, { params: { file }, signal })).data;

export const saveSheet = async (server: string, file: string, changes: SheetChanges) =>
  (await axiosInstance.post<{ size: number }>(`${base(server)}/sheet`, changes, { params: { file } })).data;

export const getWord = async (server: string, file: string, signal?: AbortSignal) =>
  (await axiosInstance.get<WordDocument>(`${base(server)}/word`, { params: { file }, signal })).data;

export const saveWord = async (server: string, file: string, changes: WordChanges) =>
  (await axiosInstance.post<{ size: number }>(`${base(server)}/word`, changes, { params: { file } })).data;

export const getPdfPages = async (server: string, file: string, signal?: AbortSignal) =>
  (await axiosInstance.get<{ pages: PdfPage[] }>(`${base(server)}/pdf/pages`, { params: { file }, signal })).data.pages;

export const assemblePdf = async (server: string, files: string[], pages: PagePick[], output: string) =>
  (await axiosInstance.post<{ size: number }>(`${base(server)}/pdf/assemble`, { files, pages, output })).data;

export const imagesToPdf = async (server: string, files: string[], output: string, pageSize: 'a4' | 'image') =>
  (await axiosInstance.post<{ size: number }>(`${base(server)}/pdf/images`, { files, output, page_size: pageSize }))
    .data;

export const exportPdf = async (server: string, file: string, output: string) =>
  (await axiosInstance.post<{ size: number }>(`${base(server)}/pdf/export`, { file, output })).data;

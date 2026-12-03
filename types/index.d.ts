// Type definitions for @andrefmsouza/print-studio 0.2

export as namespace PrintStudio;
export = PrintStudio;

declare namespace PrintStudio {
  // ---------------------------------------------------------------- template
  type PageSize = 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal' | 'custom';
  type Align = 'left' | 'center' | 'right' | 'justify';
  type VAlign = 'top' | 'middle' | 'bottom';
  type ColumnFormat = '' | 'number' | 'integer' | 'currency' | 'percent' | 'date';

  interface PageSettings {
    size: PageSize;
    orientation?: 'portrait' | 'landscape';
    /** Only for size "custom", in mm. */
    width?: number;
    height?: number;
    /** In mm. */
    margins?: { top?: number; right?: number; bottom?: number; left?: number };
  }

  interface FontSettings {
    family?: string;
    /** In pt. */
    size?: number;
    color?: string;
  }

  /** Common to every block. Distances in mm. */
  interface BlockBase {
    spaceBefore?: number;
    spaceAfter?: number;
    /** Visual nudge; does not push other blocks. */
    offsetX?: number;
    offsetY?: number;
    /** Prevents editing, moving and deleting in the editor. */
    locked?: boolean;
  }

  interface TextBlock extends BlockBase {
    type: 'text';
    /** Plain text; supports {{path.to.data}}, {{page}}, {{pages}}, {{date}}, {{time}}. */
    value: string;
    /** In pt. Defaults to the document font size. */
    fontSize?: number;
    fontFamily?: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    color?: string;
    align?: Align;
    /** Keep on one line, shrinking the font until it fits. */
    autoShrink?: boolean;
  }

  interface ImageBlock extends BlockBase {
    type: 'image';
    /** URL, data URL or a {{variable}}. */
    src: string;
    /** In mm. */
    height: number;
    align?: Align;
  }

  interface LineBlock extends BlockBase {
    type: 'line';
    /** In pt. */
    thickness?: number;
    style?: 'solid' | 'dashed' | 'dotted';
    color?: string;
    /** Vertical margin in mm. */
    margin?: number;
  }

  interface SpacerBlock extends BlockBase {
    type: 'spacer';
    height: number;
  }

  interface PageBreakBlock {
    type: 'pagebreak';
  }

  interface TableColumn {
    field: string;
    label?: string;
    /** Proportional width. */
    width?: number;
    align?: 'left' | 'center' | 'right';
    fontSize?: number;
    bold?: boolean;
    format?: ColumnFormat;
    /** Sum this column in the totals row. */
    total?: boolean;
    visible?: boolean;
  }

  interface TableBlock extends BlockBase {
    type: 'table';
    /** Path of an array in `data`. */
    source: string;
    columns: TableColumn[];
    fontSize?: number;
    borders?: 'all' | 'h' | 'none';
    borderColor?: string;
    headerBg?: string;
    headerColor?: string;
    /** Cell padding in mm. */
    padding?: number;
    zebra?: boolean;
    wrap?: boolean;
    repeatHeader?: boolean;
    showTotals?: boolean;
    totalsLabel?: string;
  }

  type SectionBlock = TextBlock | ImageBlock | LineBlock | SpacerBlock;
  type BodyBlock = SectionBlock | TableBlock | PageBreakBlock;

  interface Column {
    /** Proportional width (columns of a row are normalised to 100%). */
    width: number;
    align?: 'left' | 'center' | 'right';
    valign?: VAlign;
    blocks: SectionBlock[];
    locked?: boolean;
  }

  interface Row {
    columns: Column[];
    /** Fixed height in mm (omit for automatic). */
    height?: number;
    locked?: boolean;
  }

  interface Section {
    enabled: boolean;
    /** In mm. */
    height: number;
    /** Space between the section and the content, in mm. */
    gap?: number;
    border?: boolean;
    borderColor?: string;
    /** Header only. */
    firstPageOnly?: boolean;
    rows: Row[];
    locked?: boolean;
  }

  interface Template {
    version?: number;
    page: PageSettings;
    font?: FontSettings;
    header?: Section;
    footer?: Section;
    body?: BodyBlock[];
  }

  // ---------------------------------------------------------------- options
  /** Keys map to --ps-* CSS custom properties; any other key becomes --ps-<kebab-case>. */
  interface Theme {
    primary?: string;
    primaryText?: string;
    primarySoft?: string;
    background?: string;
    panel?: string;
    border?: string;
    inputBorder?: string;
    text?: string;
    muted?: string;
    viewer?: string;
    radius?: string;
    modalRadius?: string;
    font?: string;
    overlay?: string;
    danger?: string;
    selection?: string;
    [key: string]: string | undefined;
  }

  /**
   * Permission ids for `disable`. Disabling a prefix disables everything under it
   * (e.g. 'text' disables 'text.color', 'text.fontSize'...).
   */
  type Permission =
    | 'page' | 'page.size' | 'page.orientation' | 'page.margins' | 'page.font'
    | 'header' | 'header.enabled' | 'header.size' | 'header.border' | 'header.firstPage'
    | 'footer' | 'footer.enabled' | 'footer.size' | 'footer.border'
    | 'body'
    | 'variables'
    | 'structure' | 'dragdrop' | 'resize' | 'layout' | 'position'
    | 'text' | 'text.content' | 'text.inline' | 'text.fontSize' | 'text.style' | 'text.align' | 'text.fontFamily' | 'text.color' | 'text.autoShrink'
    | 'image' | 'image.source' | 'image.size' | 'image.align'
    | 'line' | 'spacer'
    | 'table' | 'table.source' | 'table.style' | 'table.behavior'
    | 'table.columns' | 'table.columns.label' | 'table.columns.width' | 'table.columns.align' | 'table.columns.fontSize'
    | 'table.columns.style' | 'table.columns.format' | 'table.columns.total' | 'table.columns.visible'
    | 'export' | 'export.print' | 'export.pdf' | 'export.png'
    | 'save' | 'zoom'
    | (string & {});

  interface RenderOptions {
    /** Intl locale for numbers and dates. Default 'en-US'. */
    locale?: string;
    /** ISO currency code for the "currency" format. Default 'USD'. */
    currency?: string;
    /** UI language for placeholder texts and the "Total" label. */
    lang?: string;
    labels?: Record<string, string>;
    now?: Date;
  }

  interface EditorOptions extends RenderOptions {
    template?: Template;
    data?: Record<string, unknown>;
    title?: string;
    fileName?: string;
    /** Render inside this element instead of a modal. */
    container?: HTMLElement;
    /** Restrict the left-panel tabs. */
    tabs?: Array<'page' | 'header' | 'footer' | 'body'>;
    /** Turn off features or specific fields. */
    disable?: Permission[];
    /** Preview + export only. */
    readOnly?: boolean;
    theme?: Theme;
    /** Extra class(es) on the editor root, for your own CSS. */
    className?: string;
    onSave?: (template: Template) => void;
    onChange?: (template: Template) => void;
    onClose?: (template: Template) => void;
  }

  interface HTMLOptions extends RenderOptions {
    /** Prepend a <style> with the required CSS. Default true. */
    includeStyles?: boolean;
    /** Return a full HTML document with @page set to the exact size. */
    standalone?: boolean;
    title?: string;
  }

  interface ExportOptions extends RenderOptions {
    /** Default 200. */
    dpi?: number;
    /** Image MIME type for toImages. Default 'image/png'. */
    type?: string;
    title?: string;
  }

  interface Dimensions { w: number; h: number }
  interface RenderResult { pages: number; dims: Dimensions }

  interface Editor {
    getTemplate(): Template;
    setTemplate(template: Template): void;
    setData(data: Record<string, unknown>): void;
    setTheme(theme: Theme): void;
    toHTML(options?: HTMLOptions): string;
    print(): Promise<void>;
    toPDF(options?: ExportOptions): Promise<Blob>;
    toImages(options?: ExportOptions): Promise<Blob[]>;
    close(): void;
    destroy(): void;
  }

  interface Viewer {
    readonly pages: number;
    update(template?: Template, data?: Record<string, unknown>): RenderResult;
    fit(): void;
    toHTML(options?: HTMLOptions): string;
    destroy(): void;
  }

  interface ViewerOptions extends RenderOptions {
    scale?: 'fit' | number;
    maxScale?: number;
    padding?: number;
  }

  // ---------------------------------------------------------------- API
  const version: string;
  const PAGE_SIZES: Record<Exclude<PageSize, 'custom'>, [number, number]>;
  const locales: Record<string, Record<string, string>>;
  const config: {
    theme: Theme;
    labels: Record<string, string>;
    lang: string;
    libs: { html2canvas: string; jspdf: string };
  };

  function open(options?: EditorOptions): Editor;
  function render(template: Template, data: Record<string, unknown> | undefined, container: HTMLElement, options?: RenderOptions): RenderResult;
  function viewer(element: HTMLElement, template: Template, data?: Record<string, unknown>, options?: ViewerOptions): Viewer;
  function toHTML(template: Template, data?: Record<string, unknown>, options?: HTMLOptions): string;
  function toHTML(template: Template, data: Record<string, unknown> | undefined, options: HTMLOptions & { meta: true }): { html: string; css: string; pages: number; dims: Dimensions };
  function print(template: Template, data?: Record<string, unknown>, options?: HTMLOptions): Promise<void>;
  function toPDF(template: Template, data?: Record<string, unknown>, options?: ExportOptions): Promise<Blob>;
  function toImages(template: Template, data?: Record<string, unknown>, options?: ExportOptions): Promise<Blob[]>;
  function compose(...parts: Array<Partial<Template> | null | undefined>): Template;
  function normalize(template?: Partial<Template>): Template;
  function defaultTemplate(): Template;
  function pageDims(page: PageSettings): Dimensions;
  function download(blob: Blob, fileName: string): void;
  function addLocale(lang: string, dictionary: Record<string, string>): void;
  function setLanguage(lang: string): void;
  function setTheme(theme: Theme): void;
  function setLabels(labels: Record<string, string>): void;
}

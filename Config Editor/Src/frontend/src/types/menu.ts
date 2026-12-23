export type TextFormat = 'legacy' | 'minimessage';
export type GuiClickType = 'any' | 'left' | 'right' | 'shift_left' | 'shift_right' | 'middle';
export type GuiActionKind = 'command' | 'console' | 'message' | 'open' | 'close' | 'sound' | 'buy' | 'sell' | 'raw';

export type GuiPluginId =
  | 'deluxemenus'
  | 'commandpanels'
  | 'chestcommands'
  | 'trmenu'
  | 'zmenu'
  | 'bossshoppro'
  | 'shopguiplus'
  | 'economyshopgui';

export type GuiInventoryType = 'chest' | 'hopper' | 'dispenser' | 'dropper';

export interface GuiAction {
  kind: GuiActionKind;
  value: string;
  click: GuiClickType;
}

export interface GuiItem {
  id: string;
  slots: number[];
  material: string;
  amount: number;
  name: string;
  lore: string[];
  glow: boolean;
  customModelData: number | null;
  priority: number | null;
  viewPermission: string | null;
  actions: GuiAction[];
  price: { buy: number | null; sell: number | null } | null;
  extra: Record<string, unknown>;
}

export interface GuiMenu {
  plugin: GuiPluginId;
  title: string;
  rows: number;
  inventoryType: GuiInventoryType;
  openCommands: string[];
  openPermission: string | null;
  updateInterval: number | null;
  items: GuiItem[];
  extra: Record<string, unknown>;
  textFormat: TextFormat;
}

export interface GuiPluginAdapter {
  id: GuiPluginId;
  name: string;
  website: string;
  textFormat: TextFormat;
  menuDirectories: string[];
  extensions: string[];

  detect(path: string, doc: unknown): number;
  parse(doc: unknown, path: string): GuiMenu;
  serialize(menu: GuiMenu, original: unknown): unknown;
  template(name: string): unknown;

  capabilities: {
    multiSlot: boolean;
    prices: boolean;
    clickTypes: boolean;
    viewPermission: boolean;
    priority: boolean;
    updateInterval: boolean;
    openCommands: boolean;
  };
}

export type Rec = Record<string, unknown>;

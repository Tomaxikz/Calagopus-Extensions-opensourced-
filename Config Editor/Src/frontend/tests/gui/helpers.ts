import { createRequire } from 'node:module';
import type { GuiPluginId } from '../../src/types/menu.ts';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml') as { load(text: string): unknown; dump(value: unknown): string };

export function load(text: string): unknown {
  return yaml.load(text);
}

export function roundTripYaml(value: unknown): unknown {
  return yaml.load(yaml.dump(value));
}

const DELUXE = `
menu_title: '&8&lServer Shop'
open_command:
  - shop
  - store
size: 27
update_interval: 5
open_requirement:
  requirements:
    perm:
      type: has permission
      permission: shop.open
items:
  filler:
    material: BLACK_STAINED_GLASS_PANE
    slots:
      - 0-8
      - 18-26
    display_name: ' '
  sword:
    material: diamond_sword
    slot: 11
    amount: 1
    display_name: '&b&lDiamond Sword'
    lore:
      - '&7Sharp and shiny'
      - '&7Price: &a$%vault_eco_balance%'
    enchantment_glint_override: true
    model_data: 12
    priority: 1
    hide_attributes: true
    view_requirement:
      requirements:
        vip:
          type: has permission
          permission: shop.vip
    left_click_commands:
      - '[console] give %player_name% diamond_sword 1'
      - '[message] &aBought!'
    right_click_commands:
      - '[player] warp shop'
      - '[sound] ENTITY_PLAYER_LEVELUP'
    shift_left_click_commands:
      - '[openguimenu] other_menu'
    click_commands:
      - '[close]'
      - '[broadcast] hi'
  skull:
    material: basehead-eyJ0ZXh0dXJlcyI6eyJTS0lOIjp7InVybCI6Imh0dHA6Ly90ZXh0dXJlcy5taW5lY3JhZnQubmV0L3RleHR1cmUvYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoifX19
    slot: 15
`;

const COMMANDPANELS = `
panels:
  shop:
    title: '&6&lShop'
    rows: 3
    perm: commandpanel.panel.shop
    command: shop; s
    empty: BLACK_STAINED_GLASS_PANE
    sound-on-open: BLOCK_NOTE_BLOCK_PLING
    item:
      '4':
        material: DIAMOND
        name: '&bDiamond'
        lore:
          - '&7Click to buy'
        stack: 3
        enchanted: true
        custom-model-data: 7
        commands:
          - 'console= give %cp-player-name% diamond 3'
          - 'msg= &aBought'
          - 'open= other'
          - 'sound= ENTITY_EXPERIENCE_ORB_PICKUP'
          - 'spawn'
          - 'cpc'
          - 'op= gamemode creative'
      '13':
        material: cps= self
        name: '&e%cp-player-name%'
`;

const CHESTCOMMANDS = `
menu-settings:
  name: '&1Warps'
  rows: 3
  command: 'warps; w'
  auto-refresh: 2
  open-actions: 'sound: LEVEL_UP, 1, 1'

spawn:
  MATERIAL: ender_pearl
  POSITION-X: 5
  POSITION-Y: 2
  AMOUNT: 2
  NAME: '&aSpawn'
  LORE:
    - '&7Teleport to spawn'
  ENCHANTMENTS: 'unbreaking, 1'
  PRICE: 25.5
  VIEW-PERMISSION: warps.spawn
  PERMISSION: warps.use
  KEEP-OPEN: false
  ACTIONS:
    - 'console: warp spawn %player%'
    - 'tell: &aTeleporting'
    - 'open: main'
    - 'sound: ENTITY_ENDERMAN_TELEPORT'
    - 'server: lobby'

back:
  MATERIAL: arrow
  POSITION-X: 1
  POSITION-Y: 3
  NAME: '&cBack'
  ACTIONS: 'open: main'
`;

const TRMENU = `
Title: '&8Quest Menu'
Shape:
  - '#########'
  - '#   A   #'
  - '####B####'
Icons:
  '#':
    display:
      mats: BLACK_STAINED_GLASS_PANE
      name: ' '
  A:
    display:
      mats: DIAMOND
      name: '&bQuest'
      lore:
        - '&7Do the quest'
      amount: 2
      shiny: true
    actions:
      all:
        - 'tell: &aStarted'
        - 'console: quest start %player_name%'
      left:
        - 'command: quests'
      right:
        - 'open: details'
      drop:
        - 'sound: ENTITY_VILLAGER_NO'
    condition: 'perm *quest.use'
  B:
    display:
      mats: BARRIER
      name: '&cClose'
    actions:
      - 'close'
Bindings:
  Commands:
    - quests
    - q
Options:
  Hide-Player-Inventory: true
`;

const ZMENU = `
name: "<gradient:#ff5555:#5555ff>Main Menu</gradient>"
size: 27
items:
  diamond:
    slots:
      - 10
      - 11
      - 12
    item:
      material: DIAMOND
      name: "<aqua><bold>Diamond"
      lore:
        - "<gray>Click me"
      amount: 4
      glow: true
      modelID: 9
    priority: 2
    type: DEFAULT
    view_requirement:
      requirements:
        - type: permission
          permission: menu.diamond
    actions:
      - type: player_command
        commands:
          - spawn
          - home
      - type: console_command
        commands:
          - give %player% diamond 1
      - type: message
        messages:
          - "<green>Hello"
      - type: inventory
        inventory: other
      - type: sound
        sound: ENTITY_PLAYER_LEVELUP
      - type: close
      - type: refresh
  back:
    slot: 22
    item:
      material: ARROW
      name: "<red>Back"
`;

const BOSSSHOPPRO = `
ShopName: Kits
DisplayName: '&2&lKit Shop'
signs:
  text:
    - '[Kits]'
    - '%name%'
  NeedPermissionToCreateSign: true
shop:
  Diamond:
    MenuItem:
      - 'type:DIAMOND'
      - 'amount:3'
      - 'name:&bShiny Diamonds'
      - 'lore:&7Cost: 100#&7Buy now'
      - 'enchantment:DURABILITY#1'
    Message: '&aYou bought diamonds'
    RewardType: playercommand
    Reward:
      - 'kit diamond'
    PriceType: money
    Price: 100
    InventoryLocation: 5
    ExtraPermission: kits.diamond
  Back:
    MenuItem:
      - 'type:ARROW'
      - 'name:&cBack'
    RewardType: shop
    Reward: main
    PriceType: Free
    Price: 0
    InventoryLocation: 10
`;

const SHOPGUIPLUS = `
food:
  name: '&6Food'
  enabled: true
  size: 54
  items:
    '1':
      type: item
      item:
        material: COOKED_BEEF
        quantity: 16
        name: '&cSteak'
        lore:
          - '&7Delicious'
      buyPrice: 40
      sellPrice: 10
      slot: 10
      page: 1
    '2':
      type: command
      item:
        material: GOLDEN_APPLE
        quantity: 1
      buyPrice: 500
      sellPrice: -1
      slot: 11
      page: 1
      commands:
        - give %player% golden_apple 1
        - msg %player% enjoy
`;

const ECONOMYSHOPGUI = `
pages:
  page1:
    gui-rows: 5
    title: '&dBlocks'
    fill-material: GRAY_STAINED_GLASS_PANE
    items:
      item1:
        material: DIAMOND_BLOCK
        buy: 900
        sell: 450
        slot: 13
        displayname: '&b&lDiamond Block'
        displaylore:
          - '&7Shiny'
      item2:
        material: PAPER
        buy: 6
        sell: -1
        lore:
          - 'Ancient papyrus'
        name: Papyrus
  page2:
    gui-rows: 6
    items: {}
`;

export const FIXTURES: Array<{ id: GuiPluginId; path: string; text: string }> = [
  { id: 'deluxemenus', path: 'plugins/DeluxeMenus/gui_menus/shop.yml', text: DELUXE },
  { id: 'commandpanels', path: 'plugins/CommandPanels/panels/shop.yml', text: COMMANDPANELS },
  { id: 'chestcommands', path: 'plugins/ChestCommands/menu/warps.yml', text: CHESTCOMMANDS },
  { id: 'trmenu', path: 'plugins/TrMenu/menus/quest.yml', text: TRMENU },
  { id: 'zmenu', path: 'plugins/zMenu/inventories/main.yml', text: ZMENU },
  { id: 'bossshoppro', path: 'plugins/BossShopPro/shops/kits.yml', text: BOSSSHOPPRO },
  { id: 'shopguiplus', path: 'plugins/ShopGUIPlus/shops/food.yml', text: SHOPGUIPLUS },
  { id: 'economyshopgui', path: 'plugins/EconomyShopGUI/shops/blocks.yml', text: ECONOMYSHOPGUI },
];

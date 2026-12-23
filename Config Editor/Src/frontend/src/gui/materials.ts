const COLORS = [
  'white',
  'orange',
  'magenta',
  'light_blue',
  'yellow',
  'lime',
  'pink',
  'gray',
  'light_gray',
  'cyan',
  'purple',
  'blue',
  'brown',
  'green',
  'red',
  'black',
];

const COLORED_SUFFIXES = [
  'wool',
  'stained_glass',
  'stained_glass_pane',
  'concrete',
  'concrete_powder',
  'terracotta',
  'glazed_terracotta',
  'carpet',
  'banner',
  'bed',
  'shulker_box',
  'dye',
];

const WOODS = [
  'oak',
  'spruce',
  'birch',
  'jungle',
  'acacia',
  'dark_oak',
  'mangrove',
  'cherry',
  'bamboo',
  'crimson',
  'warped',
];

const WOOD_SUFFIXES = ['planks', 'log', 'door', 'trapdoor', 'fence', 'fence_gate', 'sign', 'button', 'slab', 'stairs'];

const TIERS = ['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite'];
const TOOLS = ['sword', 'pickaxe', 'axe', 'shovel', 'hoe'];

const ARMOR_TIERS = ['leather', 'chainmail', 'iron', 'golden', 'diamond', 'netherite'];
const ARMOR = ['helmet', 'chestplate', 'leggings', 'boots'];

const EXPLICIT = `
stone granite polished_granite diorite polished_diorite andesite polished_andesite deepslate cobblestone cobbled_deepslate
grass_block dirt coarse_dirt podzol mycelium dirt_path farmland clay gravel sand red_sand sandstone red_sandstone
smooth_sandstone chiseled_sandstone cut_sandstone bedrock obsidian crying_obsidian netherrack soul_sand soul_soil basalt
blackstone end_stone end_stone_bricks purpur_block purpur_pillar prismarine prismarine_bricks dark_prismarine sea_lantern
stone_bricks mossy_stone_bricks cracked_stone_bricks chiseled_stone_bricks bricks nether_bricks red_nether_bricks
quartz_block chiseled_quartz_block quartz_pillar smooth_quartz quartz_bricks glowstone ice packed_ice blue_ice snow_block
snow powder_snow magma_block bone_block slime_block honey_block hay_block sponge wet_sponge tuff calcite amethyst_block
copper_block exposed_copper weathered_copper oxidized_copper cut_copper
coal_ore iron_ore gold_ore copper_ore diamond_ore emerald_ore lapis_ore redstone_ore nether_quartz_ore nether_gold_ore
ancient_debris deepslate_diamond_ore
coal_block iron_block gold_block diamond_block emerald_block lapis_block redstone_block netherite_block raw_iron_block
raw_gold_block raw_copper_block
coal charcoal iron_ingot gold_ingot copper_ingot netherite_ingot netherite_scrap diamond emerald lapis_lazuli redstone
quartz amethyst_shard raw_iron raw_gold raw_copper iron_nugget gold_nugget stick string feather flint gunpowder leather
paper book enchanted_book writable_book written_book map filled_map compass clock spyglass name_tag lead saddle
bone bone_meal blaze_rod blaze_powder ghast_tear ender_pearl ender_eye nether_star nether_wart slime_ball magma_cream
prismarine_shard prismarine_crystals phantom_membrane rabbit_foot rabbit_hide scute turtle_helmet nautilus_shell
heart_of_the_sea echo_shard disc_fragment_5 glow_ink_sac ink_sac clay_ball brick nether_brick fire_charge firework_rocket
firework_star glass_bottle potion splash_potion lingering_potion experience_bottle dragon_breath totem_of_undying
elytra trident crossbow bow arrow spectral_arrow tipped_arrow shield fishing_rod carrot_on_a_stick warped_fungus_on_a_stick
flint_and_steel shears bucket water_bucket lava_bucket milk_bucket powder_snow_bucket
tnt chest trapped_chest ender_chest barrel furnace blast_furnace smoker crafting_table smithing_table fletching_table
cartography_table loom grindstone stonecutter anvil chipped_anvil damaged_anvil enchanting_table brewing_stand cauldron
composter beacon conduit bell lectern jukebox note_block bookshelf chiseled_bookshelf ladder scaffold lantern
soul_lantern torch soul_torch campfire soul_campfire end_rod redstone_lamp shroomlight jack_o_lantern carved_pumpkin
pumpkin melon cake candle respawn_anchor lodestone target spawner command_block repeating_command_block chain_command_block
structure_block barrier light dragon_egg end_portal_frame
hopper dropper dispenser observer piston sticky_piston lever redstone_torch repeater comparator daylight_detector
tripwire_hook tripwire stone_button stone_pressure_plate oak_pressure_plate heavy_weighted_pressure_plate
light_weighted_pressure_plate rail powered_rail detector_rail activator_rail minecart chest_minecart furnace_minecart
hopper_minecart tnt_minecart oak_boat iron_door iron_trapdoor iron_bars chain glass glass_pane tinted_glass
apple golden_apple enchanted_golden_apple bread cookie cake pumpkin_pie mushroom_stew rabbit_stew beetroot_soup
suspicious_stew baked_potato potato poisonous_potato carrot golden_carrot beetroot melon_slice glistering_melon_slice
sweet_berries glow_berries chorus_fruit dried_kelp honey_bottle
beef cooked_beef porkchop cooked_porkchop chicken cooked_chicken mutton cooked_mutton rabbit cooked_rabbit cod cooked_cod
salmon cooked_salmon tropical_fish pufferfish rotten_flesh spider_eye fermented_spider_eye
wheat wheat_seeds beetroot_seeds melon_seeds pumpkin_seeds sugar sugar_cane bamboo cactus kelp seagrass vine lily_pad
cocoa_beans egg
oak_sapling spruce_sapling birch_sapling jungle_sapling acacia_sapling dark_oak_sapling oak_leaves spruce_leaves birch_leaves
dandelion poppy blue_orchid allium azure_bluet oxeye_daisy cornflower lily_of_the_valley wither_rose sunflower lilac rose_bush
peony fern large_fern short_grass tall_grass dead_bush red_mushroom brown_mushroom red_mushroom_block brown_mushroom_block
crimson_fungus warped_fungus crimson_nylium warped_nylium nether_sprout weeping_vines twisting_vines moss_block
azalea flowering_azalea mangrove_roots mud muddy_mangrove_roots sculk sculk_sensor sculk_shrieker
turtle_egg sniffer_egg frogspawn
player_head zombie_head skeleton_skull creeper_head wither_skeleton_skull dragon_head
white_banner painting item_frame glow_item_frame armor_stand flower_pot
music_disc_13 music_disc_cat music_disc_pigstep music_disc_otherside
wolf_spawn_egg creeper_spawn_egg zombie_spawn_egg skeleton_spawn_egg villager_spawn_egg pig_spawn_egg cow_spawn_egg
horse_armor iron_horse_armor golden_horse_armor diamond_horse_armor leather_horse_armor
goat_horn recovery_compass copper_bulb lightning_rod bundle brush mace wind_charge trial_key ominous_trial_key
knowledge_book debug_stick
`
  .split(/\s+/)
  .filter((s) => s !== '');

function buildMaterials(): string[] {
  const materials = new Set<string>(EXPLICIT);
  for (const color of COLORS) {
    for (const suffix of COLORED_SUFFIXES) {
      materials.add(`${color}_${suffix}`);
    }
  }

  for (const tier of TIERS) {
    for (const tool of TOOLS) {
      materials.add(`${tier}_${tool}`);
    }
  }

  for (const tier of ARMOR_TIERS) {
    for (const piece of ARMOR) {
      materials.add(`${tier}_${piece}`);
    }
  }

  for (const wood of WOODS) {
    for (const suffix of WOOD_SUFFIXES) {
      materials.add(`${wood}_${suffix}`);
    }
  }

  return [...materials];
}

export const COMMON_MATERIALS: string[] = buildMaterials();

const SMALL_WORDS = new Set(['of', 'the', 'and', 'on', 'a', 'o']);

const ICON_EXCEPTIONS: Record<string, string> = {
  experience_bottle: "Bottle_o'_Enchanting",
  ender_eye: 'Eye_of_Ender',
  writable_book: 'Book_and_Quill',
  map: 'Empty_Map',
  filled_map: 'Map',
  redstone: 'Redstone_Dust',
  cooked_beef: 'Steak',
  beef: 'Raw_Beef',
  chicken: 'Raw_Chicken',
  porkchop: 'Raw_Porkchop',
  mutton: 'Raw_Mutton',
  rabbit: 'Raw_Rabbit',
  cod: 'Raw_Cod',
  salmon: 'Raw_Salmon',
  jack_o_lantern: "Jack_o'Lantern",
  spawner: 'Monster_Spawner',
  grass: 'Short_Grass',
  short_grass: 'Grass',
  sign: 'Oak_Sign',
  cocoa_beans: 'Cocoa_Beans',
  lapis_lazuli: 'Lapis_Lazuli',
  clay_ball: 'Clay',
  heart_of_the_sea: 'Heart_of_the_Sea',
};

function titleWords(id: string): string[] {
  return id
    .split('_')
    .filter((w) => w !== '')
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)));
}

function cleanId(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^minecraft:/, '');
}

export function materialLabel(id: string): string {
  const clean = cleanId(id);
  if (clean.startsWith('head:')) {
    return 'Player Head';
  }

  return titleWords(clean).join(' ');
}

const PRISMARINE = 'https://raw.githubusercontent.com/PrismarineJS/minecraft-assets/master/data/26.1';

export function iconUrls(id: string): string[] {
  const clean = cleanId(id);
  if (clean === '') {
    return [];
  }
  if (clean.startsWith('head:')) {
    return [invIconUrl(clean), `${PRISMARINE}/items/player_head.png`];
  }

  const block = clean.endsWith('_pane') ? clean.slice(0, -5) : clean;

  return [invIconUrl(clean), `${PRISMARINE}/items/${clean}.png`, `${PRISMARINE}/blocks/${block}.png`];
}

export function invIconUrl(id: string): string {
  const clean = cleanId(id);
  const name = clean.startsWith('head:') ? 'Player_Head' : (ICON_EXCEPTIONS[clean] ?? titleWords(clean).join('_'));

  return `https://minecraft.wiki/images/Invicon_${name}.png`;
}

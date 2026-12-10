#include "frame.wgsl"
#include "land.wgsl"

// How the instances of one draw call map to blades (vertex shaders only).
//
// The lawn is cut into square tiles, each tile into square cells, and each cell has a fixed
// number of slots that may each hold one blade. One draw call covers a run of tiles for one kind
// of plant at one level of detail: instance i is slot (i mod slots) of cell (i / slots) of tile
// (i / slots / cells). The CPU only decides which tiles to draw (Rendering/GrassField.cs).

const KIND_THATCH: u32 = 0u;  // dead grass lying on the ground
const KIND_TUFT: u32 = 1u;    // grass growing in tufts
const KIND_WEED: u32 = 2u;    // broad-leaved weeds
const KIND_LEAF: u32 = 3u;    // fallen leaves
const KIND_MULCH: u32 = 4u;   // chips of bark and bits of twig
const KIND_CREEPER: u32 = 5u; // creeping groundcover and its flowers
const KIND_GRAVEL: u32 = 6u;  // small stones
const KIND_STONE: u32 = 7u;   // stones of a few centimetres

// Stones are lumps, not ribbons (blade_vertex.wgsl, stoneVertex).
fn isStone(kind: u32) -> bool
{
    return kind == KIND_GRAVEL || kind == KIND_STONE;
}

// Mirrors Rendering/LayerConstants.cs.
struct LayerConstants
{
    kind: u32,          // one of the KIND_ values
    cellsPerSide: u32,  // cells along one side of a tile
    slots: u32,         // slots per cell drawn at this level of detail
    fullSlots: u32,     // slots per cell at the highest level of detail
    segments: u32,      // pieces each blade is cut into along its length
    firstTile: u32,     // index of this draw's first tile in the tile list
    cellSize: f32,      // m
    minWidth: f32,      // blades are drawn at least this many metres wide (shadow map texels)
    fadeStart: f32,     // distance from the camera (m) at which this kind of plant starts to thin out
    fadeEnd: f32,       // distance at which the last of it is gone
    stride: u32,        // only one cell in stride x stride is drawn (far off, in the far tiles' pictures), 1 = every cell
    span: u32,          // tiles along a side of each entry of the tile list: 1, or more far off, where one entry
                        // stands for a block of them (its ground one plane, its cover one), every cell of each drawn

    // (Not in the original: where the slots that hold a blade are listed before they are drawn. Rendering/BladeLists.js.)
    markFirst: u32,     // the place of this draw's first slot among the marks (a bit to a slot; a whole number of blocks in)
    slotCount: u32,     // how many slots (instances) the draw has
    markRow: u32,       // slots to a row of the dispatches that go through them
    listFirst: u32,     // where this draw's stretch of the list of slots that hold a blade starts
    drawIndex: u32,     // the draw's place among the frame's indirect draws
};

// (Vulkan's push constants: a uniform buffer the host binds with a dynamic offset.)
@group(0) @binding(15) var<uniform> layer: LayerConstants;

// Mirrors Tile in Rendering/GrassField.cs.
struct Tile
{
    coordinate: vec2i,   // position in whole tiles
    keep: f32,           // share of this level's slots that are drawn, 1 near the camera and falling with distance
    height: f32,         // the ground under it, taken as flat: its height at the tile's corner (m)...
    slope: vec2f,        // ... and its rise for a metre along x and along z
    cover: vec2u,        // what covers the ground there, packed (land.wgsl, unpackCover): the first two numbers...
    coverMore: vec2u,    // ... and the last two
};

// The side of a tile (m). Mirrors GrassField.TileSize.
const TILE_SIZE: f32 = 0.4;

struct TileList
{
    tiles: array<Tile>,
};

@group(1) @binding(2) var<storage, read> tileList: TileList;

const WIDEN_POWER: f32 = 0.6;

// Where one instance's blade may grow.
struct BladeSlot
{
    cell: vec2i,     // position in whole cells of this kind
    index: u32,      // slot within the cell
    share: f32,      // share of the full number of slots that is being drawn here, 0 to 1
    widened: f32,    // how many times wider than life the blades are drawn
    thinned: f32,    // the share of the full number of blades drawn here, before any fading
    ground: GroundPlane,  // the ground under the tile it is in
    cover: Cover,         // what covers the ground there
};

fn bladeSlot(instance: i32) -> BladeSlot
{
    // (An entry for a block of span x span tiles has the cells of all of them: the same blades.)
    let drawnPerSide = max(layer.cellsPerSide * layer.span / layer.stride, 1u);
    let slotsPerTile = drawnPerSide * drawnPerSide * layer.slots;
    let tile = tileList.tiles[layer.firstTile + u32(instance) / slotsPerTile];
    let local = u32(instance) % slotsPerTile;
    let cellIndex = local / layer.slots;

    var cell = tile.coordinate * i32(layer.cellsPerSide)
             + vec2i(vec2u(cellIndex % drawnPerSide, cellIndex / drawnPerSide)) * i32(layer.stride);
    if (layer.stride > 1u)
    {
        // Which cell of its block is drawn is left to chance, so that those drawn make no grid.
        let pick = cellSeed(cell, 0x5bd1e995u) % (layer.stride * layer.stride);
        cell += vec2i(vec2u(pick % layer.stride, pick / layer.stride));
    }

    // Two things reduce the number of blades with distance. Levels of detail thin them out, and
    // the blades that are left are drawn wider: by 1 / share^WIDEN_POWER. With a power of 1 they
    // would cover exactly as much ground as before, but a few broad blades shade one another
    // less than many narrow ones and the lawn would come out brighter; this power keeps its
    // colour the same (measured, like the numbers in ground.wgsl).
    let thinned = tile.keep * f32(layer.slots) / f32(layer.fullSlots) / f32(layer.stride * layer.stride);

    // And near the end of its range each kind of plant fades away, with nothing to make up for
    // it: there the ground takes over its colour (include/ground.wgsl).
    let ground = GroundPlane(vec2f(tile.coordinate) * TILE_SIZE, tile.height, tile.slope);
    let centre = (vec2f(cell) + 0.5) * layer.cellSize;
    let rooted = onGround(ground, centre);
    let faded = sstep(layer.fadeStart, layer.fadeEnd, distanceForDetail(distance(rooted, frame.cameraPosition.xyz)));

    return BladeSlot(cell, local % layer.slots, thinned * (1.0 - faded), pow(thinned, -WIDEN_POWER), thinned, ground, unpackCover(vec4u(tile.cover, tile.coverMore)));
}

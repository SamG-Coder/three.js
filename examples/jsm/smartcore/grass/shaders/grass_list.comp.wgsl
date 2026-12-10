// Lists the slots that grass_grow.comp marked as holding a blade, each draw's in the order of its
// slots, and tells each draw how many there are: three steps, one after another, each over all the
// draws of a pass at once (their marks lie one after another: from layer.markFirst, layer.slotCount of them).
//
// The marks are a bit to a slot, 32 to a word, and 64 words to a block; a draw's start a whole
// number of blocks in.
//   countBlocks  goes through each block's words: how many marks come before each word in its
//                block, and how many the block has.
//   placeBlocks  adds up the blocks before each block in its draw: where its slots go in the
//                draw's stretch of the list; and, at a draw's last block, the draw's count of instances.
//   listBlades   puts each word's marked slots in their places, one after another: after its
//                block's and its word's.
// (Not in the original. Mirrors Rendering/BladeLists.js.)

#include "include/layer.wgsl"

struct Words
{
    values: array<u32>,
};

// One draw's arguments, as an indirect draw takes them.
struct DrawArguments
{
    vertexCount: u32,
    instanceCount: u32,
    firstVertex: u32,
    firstInstance: u32,
};

struct DrawList
{
    draws: array<DrawArguments>,
};

@group(2) @binding(0) var<storage, read_write> bladeMarks: Words;     // a bit to a slot (grass_grow.comp)
@group(2) @binding(1) var<storage, read_write> wordOffsets: Words;    // the marks before each word in its block
@group(2) @binding(2) var<storage, read_write> blockCounts: Words;    // the marks in each block
@group(2) @binding(3) var<storage, read_write> blockOffsets: Words;   // the marks before each block in its draw
@group(2) @binding(4) var<storage, read_write> grownSlots: Words;     // the list
@group(2) @binding(5) var<storage, read_write> drawList: DrawList;

// What each block of marks belongs to: written by the host as it finds the draws their places.
struct Block
{
    listFirst: u32,    // where its draw's stretch of the list starts
    firstBlock: u32,   // the first block of its draw
    drawIndex: u32,    // its draw's place among the indirect draws
    last: u32,         // 1 if it is the last block of its draw
};

struct BlockTable
{
    blocks: array<Block>,
};

@group(2) @binding(6) var<storage, read> blockTable: BlockTable;


const WORDS_IN_BLOCK: u32 = 64u;
const SLOTS_IN_BLOCK: u32 = 2048u;

@compute @workgroup_size(64)
fn countBlocks(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    if (globalInvocationId.x >= layer.slotCount / SLOTS_IN_BLOCK)
    {
        return;
    }

    let block = layer.markFirst / SLOTS_IN_BLOCK + globalInvocationId.x;
    let firstWord = block * WORDS_IN_BLOCK;
    var sum = 0u;
    for (var n = 0u; n < WORDS_IN_BLOCK; n++)
    {
        wordOffsets.values[firstWord + n] = sum;
        sum += countOneBits(bladeMarks.values[firstWord + n]);
    }

    blockCounts.values[block] = sum;
}

@compute @workgroup_size(64)
fn placeBlocks(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    if (globalInvocationId.x >= layer.slotCount / SLOTS_IN_BLOCK)
    {
        return;
    }

    let block = layer.markFirst / SLOTS_IN_BLOCK + globalInvocationId.x;
    let its = blockTable.blocks[block];
    var sum = 0u;
    for (var n = its.firstBlock; n < block; n++)
    {
        sum += blockCounts.values[n];
    }

    blockOffsets.values[block] = sum;
    if (its.last == 1u)
    {
        drawList.draws[its.drawIndex].instanceCount = sum + blockCounts.values[block];
    }
}

@compute @workgroup_size(64)
fn listBlades(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    // A word of marks at a time: its slots that hold a blade, one after another from the word's place in the list.
    if (globalInvocationId.x >= layer.slotCount / 32u)
    {
        return;
    }

    let word = layer.markFirst / 32u + globalInvocationId.x;
    let block = word / WORDS_IN_BLOCK;
    let its = blockTable.blocks[block];
    var marks = bladeMarks.values[word];
    var place = its.listFirst + blockOffsets.values[block] + wordOffsets.values[word];
    let firstSlot = (word - its.firstBlock * WORDS_IN_BLOCK) * 32u;
    while (marks != 0u)
    {
        grownSlots.values[place] = firstSlot + countTrailingZeros(marks);
        place++;
        marks &= marks - 1u;
    }
}

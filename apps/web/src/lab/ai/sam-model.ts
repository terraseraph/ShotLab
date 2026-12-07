/**
 * Tap-an-object's models, by id (the id goes into recipes as AreaObj.m, so a swap later is visible and old recipes keep
 * their meaning). SlimSAM-77 (uniform pruning of Meta's SAM ViT-B) by Zigeng Chen et al., Apache-2.0, as exported to
 * ONNX with the encoder and the prompt-encoder + mask-decoder split by Xenova (Hugging Face), 8-bit quantised, at a
 * pinned commit. Every file is checked by SHA-256 whatever the host sends.
 */
const BASE = 'https://huggingface.co/Xenova/slimsam-77-uniform/resolve/5850ab45f587c112167512ffef949107115e26a0/onnx/'

export interface SamModel {
  id: string
  /** The image encoder (run once per photo) and the decoder (run per tap). */
  encoder: { url: string; sha256: string; bytes: number }
  decoder: { url: string; sha256: string; bytes: number }
  /** Bumped when pre- or post-processing changes what the same prompts give (part of cache keys). */
  format: number
}

export const SAM_MODELS: Record<string, SamModel> = {
  'slimsam-77': {
    id: 'slimsam-77',
    encoder: { url: `${BASE}vision_encoder_quantized.onnx`, sha256: 'cce23c7b2e5d4f330932738fb67ba518e04b0d99ccdd1cccd22a7da4e01f2971', bytes: 8_882_165 },
    decoder: { url: `${BASE}prompt_encoder_mask_decoder_quantized.onnx`, sha256: 'cb90b279f549d2cab7fd6e20c38522438c65d84bdcca3d2a764cff7d857fdce2', bytes: 4_903_810 },
    format: 1
  }
}
/** The model new selections use. */
export const SAM_ID = 'slimsam-77'
export const SAM = SAM_MODELS[SAM_ID]!
export const SAM_BYTES = SAM.encoder.bytes + SAM.decoder.bytes

export const SAM_CREDIT = {
  text: 'Select object uses SlimSAM by Zigeng Chen et al. (NUS), a pruned Segment Anything model, licensed under Apache-2.0; ONNX files by Xenova.',
  source: 'https://huggingface.co/Xenova/slimsam-77-uniform',
  license: 'https://github.com/czg1225/SlimSAM/blob/master/LICENSE',
  paper: 'https://arxiv.org/abs/2312.05284'
} as const

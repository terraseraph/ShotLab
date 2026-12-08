/**
 * AI Denoise's model: RawNIND UtNet2 (Bayer) by Benoit Brummer (UCLouvain), weights CC BY 4.0, converted to ONNX
 * (weights unchanged) and mirrored by RAWmakase at a pinned commit. Checked by SHA-256 whatever the host sends.
 */
export const MODEL = {
  url: 'https://huggingface.co/pch/rawmakase-models/resolve/ce76dbfa066e6eafb1162048613534ae204346b3/rawnind-utnet2-bayer/model_bayer.onnx',
  sha256: '5111f19a66a9377002e2ff4ca87de8e3303085b33e6dc11746e42ce811bf6cc1',
  bytes: 31_057_086
} as const

/** The credit CC BY 4.0 asks for; shown wherever AI Denoise is offered. */
export const CREDIT = {
  text: 'AI Denoise uses RawNIND by Benoit Brummer (UCLouvain), model UtNet2 (Bayer), licensed under CC BY 4.0.',
  source: 'https://github.com/trougnouf/rawnind_jddc',
  license: 'https://creativecommons.org/licenses/by/4.0/',
  paper: 'https://arxiv.org/abs/2501.08924'
} as const

/** Which model a photo uses: RawNIND for Bayer RAWs, NAFNet for everything else (JPEG, PNG, WebP, HEIC, other RAWs). */
export type AiModelId = 'rawnind' | 'nafnet'

/**
 * AI Denoise's second model: NAFNet width32 trained on SIDD (real smartphone noise), by Megvii Research (Chen et al., ECCV 2022),
 * MIT (github.com/megvii-research/NAFNet, commit 2b4af71e). Exported to ONNX (fp32, opset 17) with a fixed 1x3x512x512 input `image`
 * and output `denoised`, float 0..1 sRGB encoded: one self-contained file in ShotLab's own public bucket, checked by SHA-256.
 */
export const NAFNET_URL = 'https://shotlab-models.s3.ap-southeast-2.amazonaws.com/models/nafnet-sidd-w32/v1/nafnet_w32_512.onnx'

/** Optional override (no required setting), to test a build against a local server: `?model=<url>` or localStorage `shotlab.model.nafnet`. Page only (workers have neither). */
export function nafnetUrl(): string {
  try {
    return new URLSearchParams(location.search).get('model') || localStorage.getItem('shotlab.model.nafnet') || NAFNET_URL
  } catch {
    return NAFNET_URL
  }
}

export const NAFNET = {
  sha256: 'efb0fceb73422396535d564f72ade7777f9c8c3e39d106c43a316155001d592a',
  bytes: 117_090_415,
  /** Bumped when the tiling or colour handling changes what the same photo gives (part of the OPFS cache key). */
  format: 1
} as const

/** Everything the UI says about a model. */
export const AI_MODELS: Record<AiModelId, { label: string; note: string; bytes: number; host: string; licence: string; licenceUrl: string; credit: string; source: string }> = {
  rawnind: {
    label: 'RawNIND', note: 'RAW model (RawNIND)', bytes: MODEL.bytes, host: 'Hugging Face',
    licence: 'CC BY 4.0', licenceUrl: CREDIT.license, credit: 'RawNIND by Benoit Brummer (UCLouvain)', source: CREDIT.source
  },
  nafnet: {
    label: 'NAFNet', note: 'Photo model (NAFNet)', bytes: NAFNET.bytes, host: 'ShotLab',
    licence: 'MIT', licenceUrl: 'https://github.com/megvii-research/NAFNet/blob/main/LICENSE', credit: 'NAFNet by Megvii Research (Chen et al., ECCV 2022)', source: 'https://github.com/megvii-research/NAFNet'
  }
}

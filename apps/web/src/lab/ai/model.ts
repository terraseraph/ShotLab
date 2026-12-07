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

/** Which model a photo uses: RawNIND for Bayer RAWs, SCUNet for everything else (JPEG, PNG, WebP, HEIC, other RAWs). */
export type AiModelId = 'rawnind' | 'scunet'

/**
 * AI Denoise's second model: SCUNet `color_real_psnr` (blind real-world colour denoising, PSNR-trained) by Kai Zhang et al.
 * (ETH Zurich), Apache-2.0 (github.com/cszn/SCUNet; the ONNX repo's README and metadata say Apache-2.0 too, but its LICENSE.txt
 * file is the MIT text from Kai Zhang's other repos: either way, free use with credit). Exported to ONNX by Heliosoph (weights
 * unchanged, opset 17) as a small graph plus ~73 MB of external weights, which onnxruntime-web is given through `externalData`.
 * Pinned to a Hugging Face commit; each file is checked by SHA-256. Input `image` [1,3,H,W] float32 0..1 (sRGB encoded), H and W
 * divisible by 8; output `denoised`, same shape.
 */
const SCUNET_BASE = 'https://huggingface.co/Heliosoph/scunet-onnx/resolve/6d11417ee2fbcc73783c502a238ac115097754fe/'
export const SCUNET = {
  graph: { url: `${SCUNET_BASE}scunet_color_real_psnr.onnx`, sha256: '231be201ab413dbc999d7951caa9844846b93a12a40a41e037d6b5888ed4e88c', bytes: 3_798_678 },
  /** The graph refers to this file by name, so the session is given it under exactly that path. */
  data: { url: `${SCUNET_BASE}scunet_color_real_psnr.onnx.data`, sha256: '98825ea1210b641c71e5f052f582c70c49fd44b35387ebe2c034268c17df3feb', bytes: 73_138_176, path: 'scunet_color_real_psnr.onnx.data' },
  /** Bumped when the tiling or colour handling changes what the same photo gives (part of the OPFS cache key). */
  format: 1
} as const

/** Everything the UI says about a model. */
export const AI_MODELS: Record<AiModelId, { label: string; note: string; bytes: number; licence: string; licenceUrl: string; credit: string; source: string }> = {
  rawnind: {
    label: 'RawNIND', note: 'RAW model (RawNIND)', bytes: MODEL.bytes,
    licence: 'CC BY 4.0', licenceUrl: CREDIT.license, credit: 'RawNIND by Benoit Brummer (UCLouvain)', source: CREDIT.source
  },
  scunet: {
    label: 'SCUNet', note: 'Photo model (SCUNet)', bytes: SCUNET.graph.bytes + SCUNET.data.bytes,
    licence: 'Apache-2.0', licenceUrl: 'https://github.com/cszn/SCUNet/blob/main/LICENSE', credit: 'SCUNet by Kai Zhang et al.', source: 'https://github.com/cszn/SCUNet'
  }
}

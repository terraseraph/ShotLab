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

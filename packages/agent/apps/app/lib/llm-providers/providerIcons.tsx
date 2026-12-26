import {
  Anthropic,
  Azure,
  Bedrock,
  Gemini,
  Kimi,
  LmStudio,
  Meta,
  Ollama,
  OpenAI,
  OpenRouter,
} from '@lobehub/icons'
import { Bot, Github } from 'lucide-react'
import type { FC, SVGProps } from 'react'
import ProductLogo from '@/assets/product_logo.svg'
import type { ProviderType } from './types'

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number | string
}

type IconComponent = FC<IconProps>

/** Sumo's own: SumoServe and SumoLink. */
const SumoIcon: IconComponent = ({ size = 20, className }) => (
  <img
    src={ProductLogo}
    alt=""
    width={size}
    height={size}
    className={className}
  />
)

const providerIconMap: Record<ProviderType, IconComponent | null> = {
  anthropic: Anthropic,
  openai: OpenAI,
  'openai-compatible': OpenAI,
  google: Gemini,
  openrouter: OpenRouter,
  azure: Azure,
  ollama: Ollama,
  lmstudio: LmStudio,
  // llama.cpp has no brand mark of its own; Meta's is the LLaMA association.
  'llama-cpp': Meta,
  // Strata has no mark in the icon set: the generic local-model glyph.
  strata: Bot,
  'sumo-run': SumoIcon,
  'sumo-link': SumoIcon,
  bedrock: Bedrock,
  moonshot: Kimi,
  'chatgpt-pro': OpenAI,
  'github-copilot': Github,
}

export interface ProviderIconProps {
  type: ProviderType
  size?: number
  className?: string
}

/**
 * Provider icon component that renders the appropriate icon for each provider type
 * @public
 */
export const ProviderIcon: FC<ProviderIconProps> = ({
  type,
  size = 20,
  className,
}) => {
  const IconComponent = providerIconMap[type]

  if (IconComponent) {
    return <IconComponent size={size} className={className} />
  }

  return <Bot size={size} className={className} />
}

import { motion } from 'motion/react'
import type { FC } from 'react'
import ProductLogoSvg from '@/assets/product_logo.svg'

export const NewTabBranding: FC = () => {
  return (
    <div className="space-y-4 text-center">
      <div className="mb-2 flex items-center justify-center gap-3">
        <motion.div
          layoutId="new-tab-branding"
          transition={{
            type: 'keyframes',
            damping: 20,
            stiffness: 300,
          }}
          className="flex h-32 w-32 items-center justify-center rounded-xl bg-transparent"
        >
          <img
            src={ProductLogoSvg}
            alt="Sumo"
            className="h-32 w-32 object-contain"
          />
        </motion.div>
      </div>
    </div>
  )
}

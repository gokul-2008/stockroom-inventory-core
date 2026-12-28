import React, { useState } from 'react';
import { Laptop, Headphones, Smartphone, Tv } from 'lucide-react';
import type { ProductCategory } from '../../types/inventory';

interface ProductThumbnailProps {
  src?: string;
  alt: string;
  category: ProductCategory;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASS: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-9 w-9',
  md: 'h-12 w-12',
  lg: 'h-20 w-20',
};

function CategoryFallbackIcon({ category }: { category: ProductCategory }) {
  switch (category) {
    case 'Smartphones':
      return <Smartphone className="h-4 w-4 text-[#69716B]" aria-hidden="true" />;
    case 'Laptops':
      return <Laptop className="h-4 w-4 text-[#69716B]" aria-hidden="true" />;
    case 'Televisions':
      return <Tv className="h-4 w-4 text-[#69716B]" aria-hidden="true" />;
    case 'Accessories':
      return <Headphones className="h-4 w-4 text-[#69716B]" aria-hidden="true" />;
  }
}

export const ProductThumbnail: React.FC<ProductThumbnailProps> = ({
  src,
  alt,
  category,
  size = 'sm',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${SIZE_CLASS[size]} flex shrink-0 items-center justify-center rounded-sm border border-[#DDDCD2] bg-[#F4F1E9]`}
        title={alt}
      >
        <CategoryFallbackIcon category={category} />
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_CLASS[size]} shrink-0 overflow-hidden rounded-sm border border-[#DDDCD2] bg-[#F4F1E9]`}
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    </div>
  );
};

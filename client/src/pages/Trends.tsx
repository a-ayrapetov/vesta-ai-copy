import { useQuery } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

interface TrendItem {
  name: string;
  imageUrl: string;
  link: string;
  merchant: string;
}

const TrendCard = ({ title, description, item }: { title: string; description: string; item?: TrendItem }) => (
  <Card className="h-full">
    {item && (
      <a href={item.link} target="_blank" rel="noopener noreferrer" className="block h-64 overflow-hidden rounded-t-lg bg-white">
        <img src={item.imageUrl} alt={item.name} className="w-full h-full object-contain" />
      </a>
    )}
    <CardContent className="p-4">
      <h3 className="font-semibold text-lg">{title}</h3>
      <p className="text-muted-foreground text-sm mt-1">{description}</p>
      {item && (
        <a href={item.link} target="_blank" rel="noopener noreferrer" className="text-primary text-sm mt-2 inline-block">
          {item.name}, at {item.merchant}
        </a>
      )}
    </CardContent>
  </Card>
);

interface ColorTrendProps {
  name: string;
  hexCode: string;
}

const ColorTrend = ({ name, hexCode }: ColorTrendProps) => (
  <div className="flex items-center gap-3">
    <div 
      className="w-8 h-8 rounded-full border"
      style={{ backgroundColor: hexCode }}
    />
    <span>{name}</span>
  </div>
);

export default function Trends() {
  const { data: items } = useQuery<Record<string, TrendItem>>({ queryKey: ['/api/trends'] });
  // Sample trend data - in a real app, this would come from the API
  const fashionTrends = [
    {
      id: 'blazers',
      title: 'Oversized Blazers',
      description: 'The structured yet relaxed silhouette continues to dominate casual and formal settings'
    },
    {
      id: 'sustainable',
      title: 'Sustainable Materials',
      description: 'Eco-conscious fabrics and production methods are becoming fashion essentials'
    },
    {
      id: 'accessories',
      title: 'Statement Accessories',
      description: 'Bold jewelry and accessories that elevate even the simplest outfit'
    },
  ];
  
  const colorTrends = [
    { name: 'Digital Lavender', hexCode: '#E6E6FA' },
    { name: 'Viva Magenta', hexCode: '#BB2649' },
    { name: 'Sage Green', hexCode: '#B2AC88' },
    { name: 'Tranquil Blue', hexCode: '#5D8AA8' },
    { name: 'Sunset Orange', hexCode: '#FD5E53' },
  ];
  
  return (
    <div className="container mx-auto p-4 max-w-6xl">
      <h1 className="text-2xl font-bold mb-2">Fashion Trends</h1>
      <p className="text-muted-foreground mb-6">
        Stay updated on the latest trends in the fashion world
      </p>
      
      <section className="mb-10">
        <h2 className="text-xl font-semibold mb-4">Trending Styles</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {fashionTrends.map(trend => (
            <TrendCard 
              key={trend.id}
              title={trend.title}
              description={trend.description}
              item={items?.[trend.id]}
            />
          ))}
        </div>
      </section>
      
      <Separator className="my-8" />
      
      <section>
        <h2 className="text-xl font-semibold mb-4">Color Trends</h2>
        <Card>
          <CardContent className="p-6">
            <p className="mb-4">This season's color palette features a mix of soothing neutrals and vibrant accents</p>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
              {colorTrends.map((color, index) => (
                <ColorTrend 
                  key={index}
                  name={color.name}
                  hexCode={color.hexCode}
                />
              ))}
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
/**
 * The icon list (project 976f672f; spec 4.4). Names are lucide-react component names that stand for kinds of business.
 * `words` are a few plain words each, for the agent's icon pick. GET /api/images/icons serves this list; the fetcher and the
 * swap control read it there and keep no copy. components/ui/entity-image.tsx maps every name to its component.
 */

export interface IconChoice {
  name: string;
  label: string;
  words: string[];
}

export const ICON_CHOICES: readonly IconChoice[] = [
  { name: 'Building2', label: 'Office building', words: ['business', 'company', 'office', 'corporate'] },
  { name: 'Globe', label: 'Globe', words: ['website', 'web', 'international', 'online'] },
  { name: 'Store', label: 'Shop front', words: ['shop', 'retail', 'store', 'boutique'] },
  { name: 'ShoppingBag', label: 'Shopping bag', words: ['ecommerce', 'online store', 'shopping', 'products'] },
  { name: 'Utensils', label: 'Knife and fork', words: ['restaurant', 'food', 'dining', 'catering'] },
  { name: 'Coffee', label: 'Coffee cup', words: ['coffee', 'cafe', 'bakery', 'tea'] },
  { name: 'Wine', label: 'Wine glass', words: ['wine', 'winery', 'bar', 'vineyard'] },
  { name: 'Beer', label: 'Beer mug', words: ['beer', 'brewery', 'pub', 'taproom'] },
  { name: 'Leaf', label: 'Leaf', words: ['natural', 'organic', 'wellness', 'herbal'] },
  { name: 'Trees', label: 'Trees', words: ['forest', 'outdoors', 'land', 'conservation'] },
  { name: 'Flower2', label: 'Flower', words: ['florist', 'garden', 'flowers', 'beauty'] },
  { name: 'Mountain', label: 'Mountain', words: ['mountain', 'outdoor', 'adventure', 'ski'] },
  { name: 'Waves', label: 'Waves', words: ['water', 'ocean', 'pool', 'marine'] },
  { name: 'Sun', label: 'Sun', words: ['solar', 'summer', 'travel', 'energy'] },
  { name: 'House', label: 'House', words: ['real estate', 'home', 'property', 'housing'] },
  { name: 'Hammer', label: 'Hammer', words: ['construction', 'builder', 'carpentry', 'renovation'] },
  { name: 'Wrench', label: 'Wrench', words: ['repair', 'maintenance', 'mechanic', 'service'] },
  { name: 'HardHat', label: 'Hard hat', words: ['contractor', 'construction', 'engineering', 'industrial'] },
  { name: 'Truck', label: 'Truck', words: ['trucking', 'delivery', 'logistics', 'moving'] },
  { name: 'Car', label: 'Car', words: ['automotive', 'car', 'dealer', 'auto repair'] },
  { name: 'Plane', label: 'Plane', words: ['aviation', 'travel', 'airline', 'tourism'] },
  { name: 'Ship', label: 'Ship', words: ['shipping', 'boat', 'marine', 'harbor'] },
  { name: 'HeartPulse', label: 'Heartbeat', words: ['health', 'medical', 'care', 'fitness'] },
  { name: 'Stethoscope', label: 'Stethoscope', words: ['doctor', 'clinic', 'medical', 'healthcare'] },
  { name: 'Pill', label: 'Pill', words: ['pharmacy', 'medicine', 'supplements', 'drugs'] },
  { name: 'Scale', label: 'Scales', words: ['law', 'legal', 'justice', 'attorney'] },
  { name: 'Gavel', label: 'Gavel', words: ['court', 'lawyer', 'auction', 'legal'] },
  { name: 'Landmark', label: 'Public building', words: ['government', 'bank', 'museum', 'institution'] },
  { name: 'GraduationCap', label: 'Graduation cap', words: ['education', 'school', 'university', 'training'] },
  { name: 'BookOpen', label: 'Open book', words: ['books', 'library', 'publishing', 'learning'] },
  { name: 'Music', label: 'Music note', words: ['music', 'band', 'concert', 'audio'] },
  { name: 'Camera', label: 'Camera', words: ['photography', 'photographer', 'video', 'studio'] },
  { name: 'Palette', label: 'Palette', words: ['art', 'design', 'artist', 'creative'] },
  { name: 'PenTool', label: 'Pen', words: ['design', 'agency', 'branding', 'illustration'] },
  { name: 'Film', label: 'Film', words: ['film', 'movies', 'cinema', 'production'] },
  { name: 'Mic', label: 'Microphone', words: ['podcast', 'radio', 'speaker', 'voice'] },
  { name: 'Dumbbell', label: 'Dumbbell', words: ['gym', 'fitness', 'training', 'sports'] },
  { name: 'PawPrint', label: 'Paw print', words: ['pets', 'veterinary', 'animals', 'dog'] },
  { name: 'Baby', label: 'Baby', words: ['children', 'family', 'childcare', 'parenting'] },
  { name: 'Users', label: 'People', words: ['community', 'association', 'team', 'nonprofit'] },
  { name: 'Church', label: 'Church', words: ['church', 'faith', 'ministry', 'religious'] },
  { name: 'Shield', label: 'Shield', words: ['security', 'insurance', 'protection', 'safety'] },
  { name: 'Briefcase', label: 'Briefcase', words: ['consulting', 'professional services', 'staffing', 'advisory'] },
  { name: 'Calculator', label: 'Calculator', words: ['accounting', 'bookkeeping', 'tax', 'finance'] },
  { name: 'Banknote', label: 'Banknote', words: ['finance', 'lending', 'money', 'payments'] },
  { name: 'Factory', label: 'Factory', words: ['manufacturing', 'industrial', 'factory', 'production'] },
  { name: 'Zap', label: 'Lightning bolt', words: ['electrical', 'electrician', 'power', 'energy'] },
  { name: 'Flame', label: 'Flame', words: ['heating', 'fire', 'gas', 'grill'] },
  { name: 'Droplet', label: 'Water drop', words: ['plumbing', 'water', 'cleaning', 'hydration'] },
  { name: 'Cpu', label: 'Chip', words: ['technology', 'hardware', 'computers', 'IT'] },
  { name: 'Code', label: 'Code', words: ['software', 'development', 'apps', 'saas'] },
  { name: 'Rocket', label: 'Rocket', words: ['startup', 'launch', 'growth', 'space'] },
  { name: 'Gamepad2', label: 'Game controller', words: ['games', 'gaming', 'esports', 'entertainment'] },
  { name: 'Shirt', label: 'Shirt', words: ['clothing', 'apparel', 'fashion', 't-shirts'] },
  { name: 'Gem', label: 'Gem', words: ['jewelry', 'luxury', 'gems', 'premium'] },
  { name: 'Sparkles', label: 'Sparkles', words: ['beauty', 'salon', 'cleaning', 'spa'] },
  { name: 'Newspaper', label: 'Newspaper', words: ['news', 'media', 'magazine', 'blog'] },
  { name: 'Megaphone', label: 'Megaphone', words: ['marketing', 'advertising', 'promotion', 'events'] },
  { name: 'Tent', label: 'Tent', words: ['camping', 'outdoors', 'events', 'festival'] },
  { name: 'Bike', label: 'Bicycle', words: ['cycling', 'bike shop', 'sports', 'recreation'] },
  { name: 'Fish', label: 'Fish', words: ['fishing', 'seafood', 'aquarium', 'angling'] },
  { name: 'Sprout', label: 'Sprout', words: ['farm', 'agriculture', 'gardening', 'growth'] },
  { name: 'Recycle', label: 'Recycle', words: ['recycling', 'sustainability', 'environment', 'waste'] },
];

const ICON_NAMES = new Set(ICON_CHOICES.map((c) => c.name));

export function isIconName(name: unknown): name is string {
  return typeof name === 'string' && ICON_NAMES.has(name);
}

import { ingredientKey } from '@tend/core';
import type { Ingredient } from '@tend/schema';

type Known = Pick<Ingredient, 'name' | 'aliases' | 'category' | 'location' | 'staple'>;

/** "Name|other names", per store category. English and Swedish names mean the same thing. */
const CATALOG: [Ingredient['category'], string][] = [
  ['produce', `
Onion|onion,yellow onion,brown onion,lök,gul lök,gula lökar,lökar
Red onion|rödlök,rödlökar
Spring onion|scallion,green onion,salladslök,salladslökar
Shallot|schalottenlök,schalottenlökar
Leek|purjolök
Garlic|garlic clove,clove garlic,vitlök,vitlöksklyfta,vitlöksklyftor
Ginger|ginger root,ingefära
Carrot|morot,morötter
Potato|potatis,potatisar,fast potatis
Sweet potato|sötpotatis,sötpotatisar
Tomato|tomat,tomater
Cherry tomato|cocktail tomato,körsbärstomat,körsbärstomater,cocktailtomater
Cucumber|gurka
Bell pepper|red bell pepper,red pepper,paprika röd,röd paprika,paprikor,röda paprikor
Chili|chilifrukt,chilifrukter,röda chilifrukter,röd chilifrukt,chilli,red chili,red chilli,chilipeppar,röd chili
Broccoli|broccolo
Cauliflower|blomkål
Cabbage|white cabbage,vitkål
Spinach|baby spinach,spenat,bladspenat,babyspenat
Lettuce|sallad,romansallad,romaine lettuce
Kale|grönkål
Zucchini|courgette,squash
Aubergine|eggplant,äggplanta,auberginer
Mushroom|champinjon,champinjoner,button mushroom
Celery|celery stalk,blekselleri,stjälkselleri
Celeriac|rotselleri
Parsnip|palsternacka,palsternackor
Beetroot|beet,rödbeta,rödbetor
Fennel|fänkål
Avocado|avokado,avokador
Lemon|citron,citroner
Lime|limefrukt,limefrukter
Lemon juice|citronsaft,citronjuice
Lime juice|limejuice,limesaft
Apple|äpple,äpplen
Banana|banan,bananer
Orange|apelsin,apelsiner
Basil|basilika
Parsley|persilja,bladpersilja,flat leaf parsley
Coriander|cilantro,koriander
Dill|
Mint|mynta
Chives|gräslök
Thyme|timjan
Rosemary|rosmarin`],
  ['bakery', `
Bread|bröd
Tortilla|tortillas,tortillabröd,mjuka tortillas
Pita bread|pitabröd
Breadcrumbs|breadcrumb,ströbröd,panko`],
  ['meat', `
Chicken breast|chicken breast fillet,kycklingfilé,kycklingbröstfilé,kycklingfiléer
Chicken thigh|chicken thigh fillet,kycklinglårfilé,kycklinglår
Chicken|kyckling
Minced beef|ground beef,beef mince,nötfärs
Mixed mince|blandfärs
Pork mince|ground pork,fläskfärs
Bacon|
Sausage|korv,falukorv
Ham|skinka
Chorizo|
Salmon|salmon fillet,lax,laxfilé
Cod|cod fillet,torsk,torskfilé
Prawns|prawn,shrimp,räkor
Tofu|`],
  ['dairy', `
Milk|mjölk,standardmjölk
Oat milk|havremjölk,havredryck
Cream|heavy cream,double cream,whipping cream,grädde,vispgrädde
Cooking cream|matlagningsgrädde,matgrädde
Crème fraiche|creme fraiche,crème fraîche
Sour cream|gräddfil
Yogurt|plain yogurt,plain yoghurt,naturell yoghurt,yoghurt,natural yogurt
Greek yogurt|greek yoghurt,grekisk yoghurt,turkisk yoghurt
Butter|unsalted butter,smör
Margarine|margarin
Egg|ägg
Cheese|ost,riven ost
Parmesan|parmesan cheese,parmesanost,parmigiano reggiano
Mozzarella|mozzarellaost
Feta|feta cheese,fetaost
Halloumi|halloumiost
Cream cheese|färskost,philadelphiaost
Cheddar|cheddar cheese,cheddarost`],
  ['dry', `
Flour|plain flour,all purpose flour,wheat flour,vetemjöl
Sugar|granulated sugar,caster sugar,white sugar,socker,strösocker
Brown sugar|light brown sugar,farinsocker,muscovadosocker
Icing sugar|powdered sugar,florsocker
Baking powder|bakpulver
Baking soda|bicarbonate of soda,bikarbonat
Yeast|dry yeast,jäst,torrjäst
Cornflour|cornstarch,corn starch,maizena,majsstärkelse
Vanilla sugar|vaniljsocker
Rice|ris,white rice
Basmati rice|basmatiris
Jasmine rice|jasminris
Risotto rice|arborio rice,arborioris,risottoris
Spaghetti|
Pasta|penne,tagliatelle,fusilli
Noodles|noodle,nudlar,äggnudlar,risnudlar
Couscous|
Bulgur|
Quinoa|
Oats|rolled oats,havregryn
Red lentils|red lentil,röda linser
Lentils|lentil,linser
Almonds|almond,mandel,mandlar
Walnuts|walnut,valnötter
Cashews|cashew,cashewnötter
Peanut butter|jordnötssmör
Chocolate|dark chocolate,mörk choklad,choklad
Cocoa|cocoa powder,kakao
Honey|honung`],
  ['canned', `
Chopped tomatoes|chopped tomato,crushed tomato,diced tomato,canned tomato,krossade tomater
Tomato paste|tomato puree,tomatpuré
Chickpeas|chickpea,kikärtor,kikärter
Black beans|black bean,svarta bönor
Kidney beans|kidney bean,kidneybönor
White beans|white bean,cannellini bean,vita bönor
Sweetcorn|corn,majs
Coconut milk|kokosmjölk
Tuna|tonfisk
Olives|olive,oliver
Capers|caper,kapris
Pesto|
Soy sauce|soja,sojasås,japansk soja
Fish sauce|fisksås
Oyster sauce|ostronsås
Mustard|dijon mustard,senap,dijonsenap
Ketchup|
Mayonnaise|majonnäs
Vinegar|white vinegar,ättika,vitvinsvinäger,white wine vinegar
Balsamic vinegar|balsamvinäger,balsamico
Sriracha|
Sesame oil|sesamolja
Vegetable stock|vegetable broth,grönsaksbuljong,grönsaksfond
Chicken stock|chicken broth,kycklingbuljong,kycklingfond,hönsbuljong
Beef stock|beef broth,köttbuljong,kalvfond`],
  ['spices', `
Cumin|ground cumin,spiskummin,malen spiskummin
Paprika powder|paprika,sweet paprika,paprikapulver
Smoked paprika|rökt paprikapulver,rökt paprika
Curry powder|curry
Turmeric|tumeric powder,turmeric powder,ground turmeric,gurkmeja
Cinnamon|ground cinnamon,kanel
Cardamom|ground cardamom,kardemumma
Oregano|dried oregano,torkad oregano
Chili flakes|chilli flake,red pepper flake,chiliflakes,chiliflingor
Cayenne pepper|kajennpeppar
Coriander seed|ground coriander,korianderfrö,korianderfrön,malen koriander
Garam masala|
Bay leaf|bay leave,lagerblad
Nutmeg|muskot,muskotnöt
Vanilla extract|vanilla,vaniljextrakt`],
  ['drinks', `
Coffee|kaffe
Tea|te
White wine|vitt vin,torrt vitt vin
Red wine|rött vin
Beer|öl
Juice|apelsinjuice,orange juice`],
  ['frozen', `
Peas|pea,frozen pea,gröna ärtor,ärtor
Ice cream|glass
Berries|frozen berry,frysta bär`],
  ['household', `
Toilet paper|toalettpapper
Kitchen roll|paper towel,hushållspapper
Dishwasher tablets|dishwasher tablet,maskindiskmedel
Washing-up liquid|dish soap,diskmedel
Laundry detergent|tvättmedel
Bin bags|bin bag,trash bag,soppåsar,avfallspåsar
Soap|tvål,handtvål
Shampoo|schampo
Toothpaste|tandkräm
Baking paper|parchment paper,bakplåtspapper`],
];
/** Counted as being at home until you say otherwise. */
const ASSUMED: [Ingredient['category'], string][] = [
  ['spices', `
Salt|sea salt,flingsalt,salt and pepper,salt och peppar,salt och svartpeppar,salt & pepper
Black pepper|pepper,ground black pepper,svartpeppar,peppar,nymalen svartpeppar`],
  ['other', `
Water|cold water,warm water,hot water,boiling water,vatten,kallt vatten,ljummet vatten,kokande vatten`],
  ['canned', `
Olive oil|extra virgin olive oil,olivolja
Oil|vegetable oil,rapeseed oil,sunflower oil,neutral oil,olja,rapsolja,neutral olja,matolja`],
];

const LOCATION: Record<Ingredient['category'], Ingredient['location']> = {
  produce: 'fridge', bakery: 'pantry', meat: 'fridge', dairy: 'fridge', dry: 'pantry', canned: 'pantry', spices: 'spices',
  drinks: 'pantry', frozen: 'freezer', household: 'household', other: 'pantry',
};
export const locationFor = (category: Ingredient['category']): Ingredient['location'] => LOCATION[category];

const known = new Map<string, Known>();
for (const [catalog, staple] of [[CATALOG, false], [ASSUMED, true]] as const) {
  for (const [category, text] of catalog) {
    for (const line of text.trim().split('\n')) {
      const [name, others = ''] = line.split('|') as [string, string?];
      const aliases = [...new Set([name, ...others.split(',')].map(ingredientKey).filter(Boolean))];
      const entry: Known = { name, aliases, category, location: LOCATION[category], staple };
      for (const a of aliases) if (!known.has(a)) known.set(a, entry);
    }
  }
}
export const catalogNames: string[] = [...new Set([...known.values()].map((k) => k.name))];

/** Starting values for a new ingredient. Keeps the name you wrote, whatever the language. */
export function describeIngredient(name: string): Known {
  const key = ingredientKey(name);
  const found = known.get(key);
  const label = name.charAt(0).toUpperCase() + name.slice(1);
  return found
    ? { ...found, name: label.slice(0, 100), aliases: found.aliases.filter((a) => known.get(a) === found) }
    : { name: label.slice(0, 100), aliases: [key.slice(0, 100)], category: 'other', location: 'pantry', staple: false };
}

export type Match = { match: Ingredient | null; /** Probably the same, but ask first */ maybe: Ingredient | null };

/** Only sure matches are linked. "Coconut milk" must not silently become "milk". */
export function matchIngredient(name: string, all: readonly Ingredient[]): Match {
  const key = ingredientKey(name);
  const match = all.find((i) => ingredientKey(i.name) === key || i.aliases.includes(key)) ?? null;
  if (match || known.has(key)) return { match, maybe: null };
  const words = key.split(' ');
  const maybe = all.find((i) => [ingredientKey(i.name), ...i.aliases].some((other) => {
    const theirs = other.split(' ');
    const [few, many] = theirs.length < words.length ? [theirs, words] : [words, theirs];
    return (few.length < many.length && few.every((w) => many.includes(w)) && few.some((w) => w.length > 2)) || oneTypoApart(key, other);
  })) ?? null;
  return { match: null, maybe };
}

function oneTypoApart(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = a.length >= b.length ? [a, b] : [b, a];
  return x.slice(i + 1) === y.slice(a.length === b.length ? i + 1 : i);
}

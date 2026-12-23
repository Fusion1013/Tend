export type Species = {
  id: string;
  name: string;
  latin: string;
  /** Days between waterings from April to September, in a normal pot */
  waterDays: number;
  /** Applied to waterDays from October to March */
  winter: number;
  fertilizeDays: number;
  toxicToPets: boolean;
};

const s = (name: string, latin: string, waterDays: number, toxicToPets: boolean, winter = 1.5, fertilizeDays = 30): Species => ({
  id: latin.toLowerCase().replace(/[^a-z]+/g, '-'), name, latin, waterDays, winter, fertilizeDays, toxicToPets,
});

/** Starting points only: light, pot size and temperature matter more than the species. */
export const species: Species[] = [
  s('African violet', 'Saintpaulia', 6, false),
  s('Aglaonema', 'Aglaonema commutatum', 8, true),
  s('Alocasia', 'Alocasia amazonica', 6, true),
  s('Aloe vera', 'Aloe vera', 18, true, 2, 60),
  s('Anthurium', 'Anthurium andraeanum', 7, true),
  s('Areca palm', 'Dypsis lutescens', 7, false),
  s('Basil', 'Ocimum basilicum', 2, false, 1.25, 21),
  s('Begonia', 'Begonia rex', 6, true),
  s('Bird of paradise', 'Strelitzia reginae', 7, true),
  s("Bird's nest fern", 'Asplenium nidus', 6, false),
  s('Boston fern', 'Nephrolepis exaltata', 4, false, 1.4),
  s("Burro's tail", 'Sedum morganianum', 16, false, 2, 60),
  s('Cactus', 'Cactaceae', 24, false, 2.5, 60),
  s('Calathea', 'Goeppertia', 5, false, 1.4),
  s('Cast iron plant', 'Aspidistra elatior', 12, false),
  s('Chinese money plant', 'Pilea peperomioides', 7, false),
  s('Christmas cactus', 'Schlumbergera', 9, false, 1.25),
  s('Citrus', 'Citrus limon', 6, true, 1.5, 21),
  s('Corn plant', 'Dracaena fragrans', 11, true),
  s('Croton', 'Codiaeum variegatum', 6, true),
  s('Cyclamen', 'Cyclamen persicum', 5, true, 1.25),
  s('Dieffenbachia', 'Dieffenbachia seguine', 8, true),
  s('Dragon tree', 'Dracaena marginata', 11, true),
  s('Echeveria', 'Echeveria', 16, false, 2, 60),
  s('English ivy', 'Hedera helix', 6, true),
  s('Fiddle-leaf fig', 'Ficus lyrata', 8, true),
  s('Geranium', 'Pelargonium', 6, true, 2, 21),
  s('Haworthia', 'Haworthia', 16, false, 2, 60),
  s('Heartleaf philodendron', 'Philodendron hederaceum', 8, true),
  s('Hoya', 'Hoya carnosa', 11, false),
  s('Jade plant', 'Crassula ovata', 16, true, 2, 60),
  s('Kalanchoe', 'Kalanchoe blossfeldiana', 12, true),
  s('Kentia palm', 'Howea forsteriana', 9, false),
  s('Lucky bamboo', 'Dracaena sanderiana', 7, true, 1.25, 60),
  s('Maidenhair fern', 'Adiantum raddianum', 3, false, 1.25),
  s('Mint', 'Mentha', 2, true, 1.5),
  s('Monstera', 'Monstera deliciosa', 8, true),
  s('Moth orchid', 'Phalaenopsis', 8, false, 1.25),
  s('Nerve plant', 'Fittonia albivenis', 4, false, 1.25),
  s('Olive tree', 'Olea europaea', 8, false, 2),
  s('Parlor palm', 'Chamaedorea elegans', 8, false),
  s('Peace lily', 'Spathiphyllum wallisii', 6, true, 1.4, 45),
  s('Peperomia', 'Peperomia obtusifolia', 10, false),
  s('Polka dot plant', 'Hypoestes phyllostachya', 5, false, 1.4),
  s('Ponytail palm', 'Beaucarnea recurvata', 18, false, 2, 60),
  s('Pothos', 'Epipremnum aureum', 8, true),
  s('Prayer plant', 'Maranta leuconeura', 5, false, 1.4),
  s('Rosemary', 'Salvia rosmarinus', 6, false, 2, 45),
  s('Rubber plant', 'Ficus elastica', 9, true),
  s('Schefflera', 'Schefflera arboricola', 9, true),
  s('Snake plant', 'Dracaena trifasciata', 18, true, 2, 60),
  s('Spider plant', 'Chlorophytum comosum', 7, false),
  s('String of pearls', 'Curio rowleyanus', 14, true, 2, 45),
  s('Swiss cheese vine', 'Monstera adansonii', 7, true),
  s('Syngonium', 'Syngonium podophyllum', 7, true),
  s('Tradescantia', 'Tradescantia zebrina', 6, true),
  s('Weeping fig', 'Ficus benjamina', 8, true),
  s('Yucca', 'Yucca gigantea', 14, true, 2, 45),
  s('ZZ plant', 'Zamioculcas zamiifolia', 18, true, 2, 60),
];

export const WINTER = [10, 11, 12, 1, 2, 3];
export const GROWING = [4, 5, 6, 7, 8];
export const REPOTTING = [3, 4, 5];

/** A reservoir lasts roughly twice as long as a normal watering, kept within 2 to 4 weeks. */
export const refillDays = (waterDays: number): number => Math.min(28, Math.max(14, waterDays * 2));

use std::fmt;
use hkdf::Hkdf;
use sha2::Sha256;

use crate::kdf::SessionKey;

pub const SAS_KDF_INFO: &[u8] = b"halo-v1-sas";

/// Curated dictionary of 256 unambiguous English words for SAS generation.
const SAS_WORDS: [&str; 256] = [
    "amber", "anchor", "anthem", "apex", "apple", "apron", "archer", "arrow",
    "atlas", "atom", "aurora", "avalon", "badge", "ballet", "bamboo", "banner",
    "beacon", "beetle", "bell", "bison", "blade", "blaze", "bloom", "bluff",
    "bonfire", "bonus", "border", "bottle", "breeze", "bridge", "bronze", "bubble",
    "cabin", "cactus", "cairn", "camera", "canyon", "castle", "cedar", "celeste",
    "chalk", "cherry", "cipher", "circus", "citadel", "clover", "cobalt", "comet",
    "copper", "coral", "cosmos", "cotton", "crater", "crescent", "crown", "crystal",
    "delta", "desert", "dewdrop", "diamond", "diver", "dolphin", "dragon", "drift",
    "eagle", "echo", "eclipse", "ember", "emerald", "engine", "falcon", "feather",
    "fern", "filter", "finch", "fjord", "flame", "flint", "forest", "fossil",
    "galaxy", "garden", "garnet", "geyser", "glacier", "glider", "glow", "granite",
    "grove", "harbor", "haven", "hawk", "hazard", "helix", "horizon", "humming",
    "hydra", "iceberg", "igloo", "island", "ivory", "jasper", "javelin", "jungle",
    "jupiter", "karma", "kayak", "kelp", "kestrel", "kinetic", "lagoon", "lantern",
    "lapis", "laser", "laurel", "legend", "lemon", "leopard", "liberty", "lichen",
    "lily", "limelight", "lotus", "lumen", "lunar", "magnet", "magnolia", "mango",
    "marble", "mariner", "matrix", "meadow", "meteor", "mirage", "mirror", "monarch",
    "monolith", "moonstone", "mosaic", "mountain", "nebula", "nectar", "neon", "neptune",
    "ninja", "nova", "oasis", "obsidian", "ocean", "omega", "onyx", "opal",
    "orbit", "orchid", "oriole", "orion", "osprey", "pacific", "palace", "paladin",
    "panther", "papaya", "parrot", "pathway", "pearl", "pelican", "penguin", "phoenix",
    "pioneer", "pixel", "planet", "plasma", "polar", "prism", "pulse", "pyramid",
    "quantum", "quartz", "quasar", "radar", "radiant", "rainbow", "raven", "reef",
    "relic", "rhombus", "ripple", "river", "rocket", "ruby", "saffron", "sailor",
    "sapphire", "saturn", "savanna", "scarlet", "scenic", "scroll", "serpent", "shadow",
    "shelter", "signal", "silver", "siren", "skyline", "solace", "solar", "solstice",
    "spark", "sphere", "spiral", "spring", "starfish", "stellar", "summit", "sunflower",
    "talon", "temple", "thistle", "thunder", "tiger", "timber", "titan", "topaz",
    "tornado", "torrent", "totem", "trail", "tulip", "tundra", "twilight", "typhoon",
    "ultra", "uranium", "valley", "vapor", "velvet", "venture", "vessel", "vibrant",
    "viper", "vision", "vortex", "voyage", "walrus", "willow", "winter", "wizard",
    "yacht", "yield", "zeal", "zenith", "zephyr", "zero", "zest", "zodiac"
];

/// Curated dictionary of 64 visual emojis for SAS generation.
const SAS_EMOJIS: [&str; 64] = [
    "🚀", "🦊", "💎", "🌊", "⚡", "🍀", "🦅", "🔥",
    "🌟", "🪐", "🐬", "🌸", "🛡️", "🎈", "🎯", "🧭",
    "🌈", "🌋", "🦁", "🌴", "🎨", "🔔", "🧩", "🔮",
    "🏎️", "⛺", "🎸", "🚢", "🍁", "🍄", "🗝️", "🌻",
    "🦉", "🐺", "🌙", "☀️", "❄️", "🦋", "🐝", "⛵",
    "🌵", "🌺", "🏔️", "🏰", "⚓", "👑", "🚲", "🍉",
    "🍒", "🍇", "🍓", "🍍", "🥥", "🍿", "🏀", "⚽",
    "🎾", "🎳", "🎷", "🎺", "🎻", "🕹️", "📡", "🛸"
];

/// Human-verifiable Short Authentication String (SAS) computed from the derived session key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShortAuthenticationString {
    words: [&'static str; 4],
    emojis: [&'static str; 4],
}

impl ShortAuthenticationString {
    /// Computes the SAS from a session key using HKDF-SHA256 with domain info "halo-v1-sas".
    pub fn from_session_key(session_key: &SessionKey) -> Self {
        let hk = Hkdf::<Sha256>::new(None, session_key.as_bytes());
        let mut okm = [0u8; 8];
        hk.expand(SAS_KDF_INFO, &mut okm)
            .expect("8-byte expansion cannot fail");

        // Use the first 4 bytes for 4 words (256-word dictionary)
        let words = [
            SAS_WORDS[okm[0] as usize],
            SAS_WORDS[okm[1] as usize],
            SAS_WORDS[okm[2] as usize],
            SAS_WORDS[okm[3] as usize],
        ];

        // Use bytes 4..8 modulo 64 for 4 emojis (64-emoji dictionary)
        let emojis = [
            SAS_EMOJIS[(okm[4] % 64) as usize],
            SAS_EMOJIS[(okm[5] % 64) as usize],
            SAS_EMOJIS[(okm[6] % 64) as usize],
            SAS_EMOJIS[(okm[7] % 64) as usize],
        ];

        Self { words, emojis }
    }

    pub fn words(&self) -> [&'static str; 4] {
        self.words
    }

    pub fn emojis(&self) -> [&'static str; 4] {
        self.emojis
    }

    pub fn words_string(&self) -> String {
        self.words.join("-")
    }

    pub fn emojis_string(&self) -> String {
        self.emojis.join(" ")
    }
}

impl fmt::Display for ShortAuthenticationString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.emojis_string(), self.words_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn test_sas_words_and_emojis_unique() {
        assert_eq!(SAS_WORDS.len(), 256);
        let word_set: HashSet<&str> = SAS_WORDS.iter().copied().collect();
        assert_eq!(word_set.len(), 256, "All 256 SAS words must be unique");

        assert_eq!(SAS_EMOJIS.len(), 64);
        let emoji_set: HashSet<&str> = SAS_EMOJIS.iter().copied().collect();
        assert_eq!(emoji_set.len(), 64, "All 64 SAS emojis must be unique");
    }
}

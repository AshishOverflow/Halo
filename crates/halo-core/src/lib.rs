//! Halo Core: Post-Quantum Cryptographic Protocol Engine

/// Protocol version identifier
pub const PROTOCOL_VERSION: &str = "halo-v1";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_protocol_version() {
        assert_eq!(PROTOCOL_VERSION, "halo-v1");
    }
}

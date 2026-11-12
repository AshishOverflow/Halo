# Application-Layer PQC over WebRTC Data Channels

Browser WebRTC standard DTLS implementations do not yet support post-quantum key encapsulation (ML-KEM) or digital signatures (ML-DSA). To guarantee quantum resistance across current standard browsers, Halo implements a custom post-quantum key exchange (ML-KEM-768 / ML-DSA-65) in WebAssembly and manually encrypts file chunks with AES-256-GCM before passing them into standard WebRTC data channels.

# Reliable SCTP Transport with Application-Level Flow Control

WebRTC data channels can operate either in reliable/ordered mode (SCTP) or unreliable/unordered mode (UDP-like). Implementing custom packet retransmission, selective acknowledgment, and congestion control in WebAssembly would introduce significant complexity and duplicate battle-tested browser networking logic. Halo utilizes native reliable, ordered SCTP data channels and implements flow control via the browser's `bufferedAmount` and `bufferedAmountLowThreshold` events to prevent memory bloating during bulk transfers.

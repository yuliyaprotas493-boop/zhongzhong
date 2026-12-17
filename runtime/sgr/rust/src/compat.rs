//! Exact contract profiles. No silent downgrade of stateful operations.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Profile { pub major: u16, pub minor: u16, pub features: u32 }
pub const STREAM: u32 = 1;
pub const BOOL_STATE: u32 = 2;
pub const RICH: u32 = 4;
pub const HISTORY: u32 = 8;
pub const CURRENT: Profile = Profile { major: 1, minor: 0, features: STREAM | BOOL_STATE | RICH | HISTORY };
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Compatibility { Version, MissingFeature, UnknownFeature }
pub fn negotiate(peer: Profile, required: u32) -> Result<u32, Compatibility> {
    if peer.major != CURRENT.major || peer.minor != CURRENT.minor { return Err(Compatibility::Version); }
    if required & !CURRENT.features != 0 { return Err(Compatibility::UnknownFeature); }
    let common = peer.features & CURRENT.features;
    if required & !common != 0 { return Err(Compatibility::MissingFeature); }
    Ok(common)
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn profile_matrix(){
        for features in 0..32 { for required in 0..32 {
            let got=negotiate(Profile{features,..CURRENT},required);
            assert_eq!(got.is_ok(), required & !CURRENT.features == 0 && required & !features == 0);
        }}
        assert_eq!(negotiate(Profile{major:2,..CURRENT},STREAM),Err(Compatibility::Version));
        assert_eq!(negotiate(Profile{minor:1,..CURRENT},STREAM),Err(Compatibility::Version));
    }
}

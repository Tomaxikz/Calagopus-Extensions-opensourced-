//! The cluster authority and node certificates Tether expects: ECDSA P-256 keys, one CA, and
//! node certificates whose only subject-alternative name is a DNS name equal to the node id.

use super::model::validate_node_id;
use rcgen::{
    BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, IsCa,
    Issuer, KeyPair, KeyUsagePurpose,
};
use time::{Duration, OffsetDateTime};

const AUTHORITY_NAME: &str = "Databases Everywhere Tether authority";
const AUTHORITY_DAYS: i64 = 3650;
const NODE_DAYS: i64 = 825;

pub struct GeneratedAuthority {
    pub cert_pem: String,
    pub key_pem: String,
}

pub struct IssuedNode {
    pub cert_pem: String,
    pub key_pem: String,
}

pub fn generate_authority() -> Result<GeneratedAuthority, anyhow::Error> {
    let mut params = CertificateParams::new(Vec::<String>::new())?;
    params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    let mut name = DistinguishedName::new();
    name.push(DnType::CommonName, AUTHORITY_NAME);
    params.distinguished_name = name;
    params.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
    let now = OffsetDateTime::now_utc();
    params.not_before = now - Duration::days(1);
    params.not_after = now + Duration::days(AUTHORITY_DAYS);
    let key = KeyPair::generate()?;
    let cert = params.self_signed(&key)?;
    Ok(GeneratedAuthority {
        cert_pem: cert.pem(),
        key_pem: key.serialize_pem(),
    })
}

/// A fresh key and certificate for `node_id`, signed by the stored authority. The key is not
/// kept anywhere; the caller hands it out once.
pub fn issue_node(
    authority_cert_pem: &str,
    authority_key_pem: &str,
    node_id: &str,
) -> Result<IssuedNode, anyhow::Error> {
    validate_node_id(node_id).map_err(anyhow::Error::msg)?;
    let authority_key = KeyPair::from_pem(authority_key_pem)?;
    let issuer = Issuer::from_ca_cert_pem(authority_cert_pem, authority_key)?;

    let mut params = CertificateParams::new(vec![node_id.to_owned()])?;
    let mut name = DistinguishedName::new();
    name.push(DnType::CommonName, node_id);
    params.distinguished_name = name;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![
        ExtendedKeyUsagePurpose::ServerAuth,
        ExtendedKeyUsagePurpose::ClientAuth,
    ];
    params.use_authority_key_identifier_extension = true;
    let now = OffsetDateTime::now_utc();
    params.not_before = now - Duration::days(1);
    params.not_after = now + Duration::days(NODE_DAYS);
    let key = KeyPair::generate()?;
    let cert = params.signed_by(&key, &issuer)?;
    Ok(IssuedNode {
        cert_pem: cert.pem(),
        key_pem: key.serialize_pem(),
    })
}

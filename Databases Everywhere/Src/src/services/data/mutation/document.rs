use super::{mutation_output, required_object};
use crate::{
    persistence::DatabaseRecord,
    services::data::{DataMutationInput, DataMutationOperation, QueryOutput},
};
use mongodb::bson::{Bson, Document, doc};
use shared::{State, response::DisplayError};
use std::time::Instant;

pub async fn mutate(
    state: &State,
    database: &DatabaseRecord,
    input: &DataMutationInput,
) -> Result<QueryOutput, anyhow::Error> {
    super::super::document::validate_collection(&input.object)?;
    let started = Instant::now();
    let client = super::super::document::client(state, database).await?;
    let collection = client
        .database(&database.database_name)
        .collection::<Document>(&input.object);

    let affected = match input.operation {
        DataMutationOperation::Insert => {
            required_object("inserted document", input.value.as_ref())?;
            let document = document("inserted document", input.value.as_ref())?;
            collection.insert_one(document).await?;
            1
        }
        DataMutationOperation::Update => {
            required_object("updated document", input.value.as_ref())?;
            let original = document("original document", input.original.as_ref())?;
            let identity = identity(&original)?;
            let mut replacement = document("updated document", input.value.as_ref())?;
            replacement.insert("_id", identity.clone());
            let result = collection
                .replace_one(identity_filter(identity), replacement)
                .await?;
            if result.matched_count != 1 {
                return Err(stale_document_error());
            }
            result.modified_count.max(1)
        }
        DataMutationOperation::Delete => {
            let original = document("original document", input.original.as_ref())?;
            let result = collection
                .delete_one(identity_filter(identity(&original)?))
                .await?;
            if result.deleted_count != 1 {
                return Err(stale_document_error());
            }
            result.deleted_count
        }
    };
    Ok(mutation_output(started, Some(affected)))
}

fn document(label: &str, value: Option<&serde_json::Value>) -> Result<Document, anyhow::Error> {
    serde_json::from_value(
        value
            .cloned()
            .ok_or_else(|| DisplayError::new(format!("{label} is required")))?,
    )
    .map_err(|error| {
        DisplayError::new(format!(
            "{label} is not valid MongoDB Extended JSON: {error}"
        ))
        .into()
    })
}

fn identity(document: &Document) -> Result<Bson, anyhow::Error> {
    document.get("_id").cloned().ok_or_else(|| {
        DisplayError::new("MongoDB visual updates and deletes require an _id field").into()
    })
}

fn identity_filter(identity: Bson) -> Document {
    doc! { "_id": { "$eq": identity } }
}

fn stale_document_error() -> anyhow::Error {
    DisplayError::new("the document no longer exists; refresh the visual editor and try again")
        .with_status(axum::http::StatusCode::CONFLICT)
        .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_document_ids_literal_in_mutation_filters() {
        let identity = Bson::Document(doc! { "group": "example", "number": 1 });
        let filter = identity_filter(identity.clone());
        assert_eq!(
            filter.get_document("_id").unwrap().get("$eq"),
            Some(&identity)
        );
    }

    #[test]
    fn canonical_explorer_rows_preserve_exact_bson_values() {
        let original = doc! {
            "_id": Bson::Int64(9_007_199_254_740_993),
            "long": Bson::Int64(1),
            "int": Bson::Int32(-1),
            "double": Bson::Double(1.0),
        };
        let editable = Bson::Document(original.clone()).into_canonical_extjson();
        assert_eq!(
            document("original document", Some(&editable)).unwrap(),
            original
        );
    }
}
